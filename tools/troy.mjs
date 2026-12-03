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
  node tools/troy.mjs account get [--json]      Show identity and eligible operations
  node tools/troy.mjs account quota
  node tools/troy.mjs artwork status draft|remix SOURCE_ID VERSION_ID
  node tools/troy.mjs artwork select draft|remix SOURCE_ID VERSION_ID EDIT_ID REVISION BUNDLE_PATH
  node tools/troy.mjs artwork clear draft|remix SOURCE_ID VERSION_ID EDIT_ID REVISION
  node tools/troy.mjs artwork upload draft|remix SOURCE_ID VERSION_ID EDIT_ID REVISION IMAGE_FILE
  node tools/troy.mjs artwork edit-status|cancel draft|remix SOURCE_ID VERSION_ID EDIT_ID
  node tools/troy.mjs captures status draft|remix SOURCE_ID VERSION_ID
  node tools/troy.mjs captures retry draft|remix SOURCE_ID VERSION_ID RETRY_ID
  node tools/troy.mjs removals status draft|remix SOURCE_ID [--version REMIX_VERSION_ID]
  node tools/troy.mjs removals remove draft|remix SOURCE_ID EXPECTED_CURRENT_VERSION_ID|--without-current-version [--version REMIX_VERSION_ID]
  node tools/troy.mjs ads status|cleanup SOURCE_ID VERSION_ID
  node tools/troy.mjs ads push|resume SOURCE_ID VERSION_ID UPLOAD_ID playable.zip
  node tools/troy.mjs ads download SOURCE_ID VERSION_ID ACCEPTED_ID OUTPUT.zip
  node tools/troy.mjs ads cancel|remove SOURCE_ID VERSION_ID UPLOAD_OR_ACCEPTED_ID
  node tools/troy.mjs downloads draft|published|remix SOURCE_OR_GAME_ID VERSION_ID OUTPUT.zip
  node tools/troy.mjs profile get | profile update --file edit.json
  node tools/troy.mjs profile avatar EDIT_ID PROFILE_REVISION IMAGE_FILE
  node tools/troy.mjs profile avatar-status|avatar-cancel EDIT_ID
  node tools/troy.mjs preferences get | preferences update --file edit.json
  node tools/troy.mjs tags list [--limit 1..50] [--cursor CURSOR]
  node tools/troy.mjs sources list | sources get SOURCE_ID
  node tools/troy.mjs versions list SOURCE_ID | versions get SOURCE_ID VERSION_ID
  node tools/troy.mjs versions update SOURCE_ID VERSION_ID --file metadata.json
  node tools/troy.mjs versions details SOURCE_ID VERSION_ID
  node tools/troy.mjs versions edit SOURCE_ID VERSION_ID --file details.json
  node tools/troy.mjs previews open SOURCE_ID VERSION_ID
  node tools/troy.mjs previews remix PROJECT_ID VERSION_ID
  node tools/troy.mjs urls check SLUG [--source SOURCE_ID]
  node tools/troy.mjs planner open|readiness --file target.json
  node tools/troy.mjs planner reply|finalize|save|reset|resume|complete SESSION_ID --file step.json
  node tools/troy.mjs planner voice-bootstrap|voice-connect SESSION_ID --file connection.json
  node tools/troy.mjs remix-sources|remixes|planner-sessions|remix-jobs list [--cursor CURSOR]
  node tools/troy.mjs remix-jobs start OPERATION_ID --file build.json
  node tools/troy.mjs remix-jobs retry JOB_ID OPERATION_ID
  node tools/troy.mjs remix-jobs cancel|clear JOB_ID
  node tools/troy.mjs remix-sources|remixes|planner-sessions|remix-jobs get ID
  node tools/troy.mjs remix-tags list [--cursor CURSOR]
  node tools/troy.mjs remix-versions details PROJECT_ID VERSION_ID
  node tools/troy.mjs remix-versions edit|update PROJECT_ID VERSION_ID --file changes.json
  node tools/troy.mjs remix-versions save|activate|prepare PROJECT_ID VERSION_ID --file selection.json
  node tools/troy.mjs remix-versions list PROJECT_ID | remix-versions get PROJECT_ID VERSION_ID
  node tools/troy.mjs games list | games get GAME_ID
  node tools/troy.mjs uploads list --source SOURCE_ID | uploads get SESSION_ID
  node tools/troy.mjs uploads inspect GAME_FOLDER|GAME.zip|FILE...
  node tools/troy.mjs uploads push GAME_FOLDER|GAME.zip|FILE... --file release.json --journal transfer.json [--source SOURCE_ID] [--ad-file playable.zip]
  node tools/troy.mjs uploads resume transfer.json [GAME_FOLDER|GAME.zip|FILE...] [--ad-file playable.zip]
  node tools/troy.mjs uploads cancel transfer.json
  node tools/troy.mjs publications list | publications get REQUEST_ID
  node tools/troy.mjs publications submit REQUEST_ID --file publication.json
  node tools/troy.mjs publications retry REQUEST_ID ATTEMPT_ID
  node tools/troy.mjs publications status REQUEST_ID [--wait 120]
Options: --json, --limit 1..50, --cursor CURSOR, --emulator [--api-url URL]
Creator API manages your account. The in-game Game API remains separate.`;
const safeId = value => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,199}$/.test(value)) throw new CreatorError("usage", "Supply a valid resource identifier.", 2);
  return value;
};
async function readEditFile(filename) {
  try {
    const file = await open(filename, "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 65536) throw new Error();
      return JSON.parse(await file.readFile("utf8"));
    } finally { await file.close(); }
  } catch { throw new CreatorError("usage", "Supply a readable JSON file of at most 64 KiB.", 2); }
}
export async function run(argv, { output = value => console.log(value), progress = value => console.error(value) } = {}) {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new CreatorError("node_version", "Node 22+ is required.", 2);
  const { values, positionals: words } = parseArgs({ args: argv, allowPositionals: true, options: {
    json: { type: "boolean" }, help: { type: "boolean", short: "h" }, emulator: { type: "boolean" },
    "api-url": { type: "string" }, label: { type: "string" }, wait: { type: "string" },
    cursor: { type: "string" }, limit: { type: "string" }, source: { type: "string" }, file: { type: "string" },
    version: { type: "string" }, "without-current-version": { type: "boolean" }, journal: { type: "string" }, "ad-file": { type: "string" },
  } });
  const emit = data => output(values.json ? JSON.stringify({ apiVersion: "v1", data }) : typeof data === "string" ? data : JSON.stringify(data, null, 2));
  if (values.help || words.length === 0) { output(usage); return; }
  if (words[0] === "uploads" && words[1] === "inspect") {
    const { inspectBundle } = await import("./creator/bundle.mjs");
    const { manifest, entryFile, skippedPaths } = await inspectBundle(words.slice(2));
    emit({ ...manifest, entryFile, skippedPaths }); return;
  }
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
  if (words[0] === "profile" && ["avatar", "avatar-status", "avatar-cancel"].includes(words[1])) {
    const route = "/profile/avatar/" + safeId(words[2]);
    if (words[1] !== "avatar" && words.length === 3) {
      emit(await client.request(words[1] === "avatar-status" ? route : route + "/cancel",
        words[1] === "avatar-status" ? undefined : { method: "POST", body: {} }));
      return;
    }
    if (words[1] !== "avatar" || words.length !== 5 || !/^[a-f0-9]{64}$/.test(words[3])) throw new CreatorError("usage", "Supply an edit ID, profile revision and local image.", 2);
    const handle = await open(words[4], "r");
    let image;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size < 1 || stat.size > 8 * 1024 * 1024) throw new CreatorError("usage", "Choose an image up to 8 MiB.", 2);
      const bytes = Buffer.alloc(stat.size + 1);
      let size = 0;
      while (size < bytes.length) {
        const { bytesRead } = await handle.read(bytes, size, bytes.length - size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size !== stat.size) throw new CreatorError("usage", "The image changed while reading it.", 2);
      image = bytes.subarray(0, size);
    } finally { await handle.close(); }
    const { createHash } = await import("node:crypto");
    const grant = await client.request(route + "/begin", { method: "POST", body: {
      expectedRevision: words[3], size: image.length, sha256: createHash("sha256").update(image).digest("hex"),
    } });
    if (grant.state === "cancelled") { emit(grant); return; }
    if (grant.uri) {
      const { transferFile } = await import("./creator/transfer.mjs");
      await transferFile(grant.uri, new Blob([image]), client.environment);
    }
    emit(await client.request(route + "/complete", { method: "POST", body: {}, timeout: 540000 }));
    return;
  }
  if (command === "publications submit" && words.length === 3 && values.file) {
    emit(await client.request(`/publications/${safeId(words[2])}/submit`, { method: "POST", body: await readEditFile(values.file) }));
    return;
  }
  if (command === "publications retry" && words.length === 4) {
    emit(await client.request(`/publications/${safeId(words[2])}/retry`, { method: "POST", body: { attemptId: safeId(words[3]) } }));
    return;
  }
  if (command === "publications status" && words.length === 3) {
    const route = `/publications/${safeId(words[2])}/status`;
    const seconds = Number(values.wait ?? 0);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 600) throw new CreatorError("usage", "Choose a wait between 0 and 600 seconds.", 2);
    const until = Date.now() + seconds * 1000;
    let status = await client.request(route);
    while (Date.now() < until && ["queued", "running"].includes(status.executionStatus)) {
      await sleep(Math.min(2000, until - Date.now()));
      status = await client.request(route);
    }
    emit(status);
    return;
  }
  if (words[0] === "artwork") {
    const { artworkCommand } = await import("./creator/artwork.mjs");
    emit(await artworkCommand(client, words, safeId));
    return;
  }
  if (words[0] === "captures") {
    const [, action, type, sourceId, versionId, retryId] = words;
    const retry = action === "retry";
    if (!["draft", "remix"].includes(type) || (!retry && action !== "status") || words.length !== (retry ? 6 : 5)) {
      throw new CreatorError("usage", "Check captures arguments with --help.", 2);
    }
    const route = `/${type === "draft" ? "sources" : "remixes"}/${safeId(sourceId)}/versions/${safeId(versionId)}/capture`;
    emit(await client.request(retry ? route + "/retries/" + safeId(retryId) : route,
      retry ? { method: "POST", body: {}, timeout: 540000 } : undefined));
    return;
  }
  if (words[0] === "removals") {
    const [, action, kind, sourceId, expected] = words;
    const unversioned = values["without-current-version"] === true;
    if (!["draft", "remix"].includes(kind) || (values.version && kind !== "remix") ||
      !((action === "status" && words.length === 4 && !unversioned) || (action === "remove" && words.length === (unversioned ? 4 : 5)))) {
      throw new CreatorError("usage", "Check removals arguments with --help.", 2);
    }
    const collection = kind === "draft" ? "sources" : "remixes";
    const version = values.version ? "/versions/" + safeId(values.version) : "";
    const route = "/" + collection + "/" + safeId(sourceId) + version + "/removal";
    emit(await client.request(route, action === "status" ? undefined : {
      method: "POST", body: { expectedCurrentVersionId: unversioned ? null : safeId(expected) }, timeout: 540000,
    }));
    return;
  }
  if (words[0] === "ads") {
    const { adCommand } = await import("./creator/ads.mjs");
    emit(await adCommand(client, words)); return;
  }
  if (words[0] === "downloads" && ["draft", "remix", "published"].includes(words[1]) && words.length === 5) {
    const collection = { draft: "sources", remix: "remixes", published: "games" }[words[1]];
    const { downloadZip } = await import("./creator/downloads.mjs");
    emit(await downloadZip(client, `/${collection}/${safeId(words[2])}/versions/${safeId(words[3])}/download`, words[4]));
    return;
  }
  if (words[0] === "previews" && ["open", "remix"].includes(words[1]) && words.length === 4) {
    const collection = words[1] === "remix" ? "remixes" : "sources";
    emit(await client.request(`/${collection}/${safeId(words[2])}/versions/${safeId(words[3])}/preview`, { method: "POST", body: {} }));
    return;
  }
  if (words[0] === "uploads" && ["push", "resume", "cancel"].includes(words[1])) {
    const { uploadCommand } = await import("./creator/uploads.mjs");
    emit(await uploadCommand({ words, values, client, identity, readEditFile, progress })); return;
  }
  if (["auth status", "account get"].includes(command) && words.length === 2) { emit(identity); return; }
  if (command === "auth sessions") {
    if (words[2] === "list" && words.length === 3) { emit(await client.request(`/auth/sessions${values.cursor ? `?cursor=${encodeURIComponent(values.cursor)}` : ""}`)); return; }
    if (words[2] === "revoke" && words.length === 4) {
      emit(await client.request(`/auth/sessions/${safeId(words[3])}`, { method: "DELETE" }));
      if (words[3] === credential.sessionId) await store.clear(); return;
    }
  }
  if (command === "account quota" && words.length === 2) { emit(await client.request("/quota")); return; }
  if (["profile", "preferences"].includes(words[0]) && words.length === 2) {
    const route = words[0] === "profile" ? "/profile" : "/profile/preferences";
    if (words[1] === "get") { emit(await client.request(route)); return; }
    if (words[1] === "update" && values.file) {
      emit(await client.request(route, { method: "PATCH", body: await readEditFile(values.file) }));
      return;
    }
  }
  const query = new URLSearchParams();
  if (values.limit) query.set("limit", values.limit); if (values.cursor) query.set("cursor", values.cursor);
  if (["tags list", "remix-tags list"].includes(command) && words.length === 2) { emit(await client.request(`/${words[0]}?${query}`)); return; }
  if (command === "urls check" && words.length === 3) {
    if (values.source) query.set("sourceId", safeId(values.source));
    emit(await client.request(`/public-urls/${safeId(words[2])}?${query}`)); return;
  }
  if (words[0] === "remix-jobs" && ["start", "retry", "cancel", "clear"].includes(words[1])) {
    const [, action, id, retryId] = words;
    if (words.length !== (action === "retry" ? 4 : 3) || (action === "start" && !values.file)) {
      throw new CreatorError("usage", "Supply the job arguments shown in --help.", 2);
    }
    const target = action === "start" ? "/remix-builds/" + safeId(id)
      : "/remix-jobs/" + safeId(id) + "/" + (action === "retry" ? "retries/" + safeId(retryId) : action);
    const body = action === "start" ? await readEditFile(values.file) : {};
    emit(await client.request(target, { method: "POST", body, timeout: 540000 }));
    return;
  }
  if (words[0] === "planner") {
    const action = words[1];
    const sourceStep = ["open", "readiness"].includes(action);
    if (!["readiness", "open", "save", "reply", "finalize", "resume", "reset", "complete", "voice-bootstrap", "voice-connect"].includes(action)
      || words.length !== (sourceStep ? 2 : 3) || !values.file) throw new CreatorError("usage", "Supply the planner step and its JSON file.", 2);
    const route = "/planner-sessions/" + (sourceStep ? "" : safeId(words[2]) + "/") + action;
    emit(await client.request(route, { method: "POST", body: await readEditFile(values.file), timeout: 540000 }));
    return;
  }
  if (words[0] === "remix-versions") {
    const route = "/remixes/" + safeId(words[2]) + "/versions";
    if (["details", "edit", "update"].includes(words[1]) && words.length === 4) {
      const target = route + "/" + safeId(words[3]) + (words[1] === "update" ? "/metadata" : "/details");
      if (words[1] === "details") emit(await client.request(target));
      else {
        if (!values.file) throw new CreatorError("usage", "Supply --file changes.json.", 2);
        emit(await client.request(target, { method: "PATCH", body: await readEditFile(values.file) }));
      }
      return;
    }
    if (["save", "activate", "prepare"].includes(words[1]) && words.length === 4 && values.file) {
      emit(await client.request(route + "/" + safeId(words[3]) + "/" + words[1], {
        method: "POST", body: await readEditFile(values.file), timeout: 540000,
      }));
      return;
    }
    if (words[1] === "list" && words.length === 3) { emit(await client.request(route + "?" + query)); return; }
    if (words[1] === "get" && words.length === 4) { emit(await client.request(route + "/" + safeId(words[3]))); return; }
  }
  if (words[0] === "versions") {
    const route = `/sources/${safeId(words[2])}/versions`;
    if (words.length === 4 && ["details", "edit"].includes(words[1])) {
      const detailsRoute = `${route}/${safeId(words[3])}/details`;
      if (words[1] === "details") emit(await client.request(detailsRoute));
      else {
        if (!values.file) throw new CreatorError("usage", "Supply --file details.json.", 2);
        emit(await client.request(detailsRoute, { method: "PATCH", body: await readEditFile(values.file) }));
      }
      return;
    }
    if (words[1] === "update") {
      if (words.length !== 4 || !values.file) throw new CreatorError("usage", "Supply a source, version and --file metadata.json.", 2);
      const version = safeId(words[3]);
      const body = await readEditFile(values.file);
      emit(await client.request(route + "/" + version + "/metadata", { method: "PATCH", body }));
      return;
    }
    if (words[1] === "list" && words.length === 3) { emit(await client.request(`${route}?${query}`)); return; }
    if (words[1] === "get" && words.length === 4) { emit(await client.request(`${route}/${safeId(words[3])}`)); return; }
  }
  if (["sources", "games", "uploads", "publications", "remix-sources", "remixes", "planner-sessions", "remix-jobs"].includes(words[0])) {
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
    const result = { error: { code: error.code ?? "local_error", message: error.message, ...(error.details?.reason ? { reason: error.details.reason } : {}) } };
    if (process.argv.includes("--json")) console.log(JSON.stringify(result)); else console.error(`${result.error.code}: ${result.error.message}`);
    process.exitCode = error.exitCode ?? 1;
  });
}
