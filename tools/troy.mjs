#!/usr/bin/env node
import { parseArgs } from "node:util";
import { hostname } from "node:os";
import { open } from "node:fs/promises";
import { readGameInformation } from "./game-information.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { ConfigStore, environment } from "./creator/config.mjs";
import { CreatorClient, CreatorError } from "./creator/client.mjs";

const usage = `TROY Creator CLI (Node 22+)
  node tools/troy.mjs information validate GAME_FOLDER [--json]
  node tools/troy.mjs auth login [--label "My terminal"] [--wait 600]
  node tools/troy.mjs auth status | auth logout
  node tools/troy.mjs auth sessions list [--cursor CURSOR]
  node tools/troy.mjs auth sessions revoke SESSION_ID
  node tools/troy.mjs account get | account quota
  node tools/troy.mjs sources list | sources get SOURCE_ID
  node tools/troy.mjs versions list SOURCE_ID | versions get SOURCE_ID VERSION_ID
  node tools/troy.mjs versions update SOURCE_ID VERSION_ID --file metadata.json
  node tools/troy.mjs games list | games get GAME_ID
  node tools/troy.mjs uploads list --source SOURCE_ID | uploads get SESSION_ID
  node tools/troy.mjs publications list | publications get REQUEST_ID
Options: --json, --limit 1..50, --cursor CURSOR, --emulator [--api-url URL]
Creator API manages your account. The in-game Game API remains separate.`;
const safeId = value => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,199}$/.test(value)) throw new CreatorError("usage", "Supply a valid resource identifier.", 2);
  return value;
};
export async function run(argv, { output = value => console.log(value), progress = value => console.error(value) } = {}) {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new CreatorError("node_version", "Node 22+ is required.", 2);
  const { values, positionals: words } = parseArgs({ args: argv, allowPositionals: true, options: {
    json: { type: "boolean" }, help: { type: "boolean", short: "h" }, emulator: { type: "boolean" },
    "api-url": { type: "string" }, label: { type: "string" }, wait: { type: "string" },
    cursor: { type: "string" }, limit: { type: "string" }, source: { type: "string" }, file: { type: "string" },
  } });
  const emit = data => output(values.json ? JSON.stringify({ apiVersion: "v1", data }) : typeof data === "string" ? data : JSON.stringify(data, null, 2));
  if (values.help || words.length === 0) { output(usage); return; }
  if (words[0] === "information" && words[1] === "validate" && words.length === 3) {
    emit(await readGameInformation(words[2], { checkControls: true }));
    return;
  }
  const env = environment({ emulator: values.emulator, apiUrl: values["api-url"] });
  const store = new ConfigStore(env);
  const command = words.slice(0, 2).join(" ");
  if (command === "auth login") {
    if (words.length !== 2) throw new CreatorError("usage", "auth login takes no positional arguments.", 2);
    const seconds = Number(values.wait ?? 600);
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 600) throw new CreatorError("usage", "Login --wait must be 5..600 seconds.", 2);
    const client = new CreatorClient(env);
    const challenge = await client.request("/auth/device/start", { method: "POST", body: { label: values.label ?? hostname().slice(0, 80) } });
    if (!/^[A-F0-9]{16}$/.test(challenge.userCode ?? "") || !/^[A-Za-z0-9_-]{43}$/.test(challenge.deviceCode ?? "")) throw new CreatorError("invalid_response", "Invalid login challenge.");
    progress(`Open ${challenge.verificationUri}\nCode: ${challenge.userCode}\nApprove only this terminal and verify the account shown.`);
    const deadline = Date.now() + Math.min(seconds, challenge.expiresIn) * 1000;
    let interval = Math.max(5, Number(challenge.interval) || 5);
    const pending = () => new CreatorError("pending", "Login approval was not received before the wait deadline. Run auth login again.", 5);
    while (Date.now() + interval * 1000 <= deadline) {
      await sleep(interval * 1000);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw pending();
      let result;
      try { result = await client.request("/auth/device/poll", { method: "POST", body: { deviceCode: challenge.deviceCode }, timeout: Math.min(30000, remaining) }); }
      catch (error) { if (Date.now() >= deadline) throw pending(); throw error; }
      if (Date.now() >= deadline) throw pending();
      if (result.state === "authorized") {
        client.credential = result;
        const identity = await client.identity();
        await store.save({ token: result.token, uid: result.uid, sessionId: result.sessionId });
        emit({ ...identity, environment: env.name }); return;
      }
      if (result.state === "denied") throw new CreatorError("access_denied", "Login was denied in the browser.", 3);
      if (!["pending", "slow_down"].includes(result.state)) throw new CreatorError("invalid_response", "Unexpected login status.");
      interval = Math.max(interval, Number(result.interval) || 5);
    }
    throw pending();
  }
  const credential = await store.read();
  if (!credential) throw new CreatorError("unauthenticated", "No terminal session for this environment. Run auth login.", 3);
  const client = new CreatorClient(env, credential);
  if (command === "auth logout" && words.length === 2) {
    try { await client.identity(); await client.request(`/auth/sessions/${safeId(credential.sessionId)}`, { method: "DELETE" }); }
    catch (error) { if (error.code !== "unauthenticated") throw error; }
    await store.clear(); emit({ loggedOut: true }); return;
  }
  const identity = await client.identity();
  if (["auth status", "account get"].includes(command) && words.length === 2) { emit(identity); return; }
  if (command === "auth sessions") {
    if (words[2] === "list" && words.length === 3) { emit(await client.request(`/auth/sessions${values.cursor ? `?cursor=${encodeURIComponent(values.cursor)}` : ""}`)); return; }
    if (words[2] === "revoke" && words.length === 4) {
      emit(await client.request(`/auth/sessions/${safeId(words[3])}`, { method: "DELETE" }));
      if (words[3] === credential.sessionId) await store.clear(); return;
    }
  }
  if (command === "account quota" && words.length === 2) { emit(await client.request("/quota")); return; }
  const query = new URLSearchParams();
  if (values.limit) query.set("limit", values.limit); if (values.cursor) query.set("cursor", values.cursor);
  if (words[0] === "versions") {
    const route = `/sources/${safeId(words[2])}/versions`;
    if (words[1] === "update") {
      if (words.length !== 4 || !values.file) throw new CreatorError("usage", "Supply a source, version and --file metadata.json.", 2);
      const version = safeId(words[3]);
      let body;
      try {
        const file = await open(values.file, "r");
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.size > 65536) throw new Error();
          body = JSON.parse(await file.readFile("utf8"));
        } finally { await file.close(); }
      } catch { throw new CreatorError("usage", "Supply a readable JSON file of at most 64 KiB.", 2); }
      emit(await client.request(route + "/" + version + "/metadata", { method: "PATCH", body }));
      return;
    }
    if (words[1] === "list" && words.length === 3) { emit(await client.request(`${route}?${query}`)); return; }
    if (words[1] === "get" && words.length === 4) { emit(await client.request(`${route}/${safeId(words[3])}`)); return; }
  }
  if (["sources", "games", "uploads", "publications"].includes(words[0])) {
    if (words[1] === "list" && words.length === 2) {
      if (words[0] === "uploads") query.set("sourceId", safeId(values.source));
      emit(await client.request(`/${words[0]}?${query}`)); return;
    }
    if (words[1] === "get" && words.length === 3) { emit(await client.request(`/${words[0]}/${safeId(words[2])}`)); return; }
  }
  throw new CreatorError("usage", "Unknown command. Use --help.", 2);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch(error => {
    const result = { error: { code: error.code ?? "local_error", message: error.message } };
    if (process.argv.includes("--json")) console.log(JSON.stringify(result)); else console.error(`${result.error.code}: ${result.error.message}`);
    process.exitCode = error.exitCode ?? 1;
  });
}
