import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigStore, environment } from "../tools/creator/config.mjs";
import { CreatorClient } from "../tools/creator/client.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const token = "t".repeat(43), sessionId = "a".repeat(64);
const fixture = { token, uid: "owner", sessionId };
test("public OpenAPI operations and schema references remain explicit", async () => {
  const contract = JSON.parse(await readFile(new URL("../creator-openapi.json", import.meta.url)));
  assert.equal(contract.openapi, "3.1.0");
  const operations = Object.values(contract.paths).flatMap(item => Object.values(item));
  assert.equal(new Set(operations.map(op => op.operationId)).size, operations.length);
  assert.equal(contract.paths["/profile"].get.operationId, "getCreatorProfile");
  assert.equal(contract.paths["/tags"].get.operationId, "listDiscoveryTags");
  for (const operation of operations) {
    const schema = operation.responses["200"].content["application/json"].schema;
    assert(contract.components.schemas[schema.properties.data.$ref.split("/").at(-1)]);
  }
  assert.equal(contract.paths["/auth/device/start"].post.security.length, 0);
  assert.equal(contract.paths["/uploads"].get.parameters.find(item => item.name === "sourceId").required, true);
});
async function folder(t) { const value = await mkdtemp(path.join(tmpdir(), "TROY creator with spaces ")); t.after(() => rm(value, { recursive: true, force: true })); return value; }
function cli(args, config) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ["tools/troy.mjs", ...args], { cwd: root,
      env: { ...process.env, TROY_CONFIG_HOME: config }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => stdout += chunk); child.stderr.on("data", chunk => stderr += chunk);
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
}
test("credentials remain private, environment-bound and outside repositories", async t => {
  const base = await folder(t), location = path.join(base, "config");
  const prod = new ConfigStore(environment(), location);
  await prod.save(fixture); assert.deepEqual((await prod.read()).token, token);
  assert.equal(await new ConfigStore(environment({ emulator: true }), location).read(), null);
  if (process.platform === "win32") {
    const acl = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1'); $p=($input|Out-String|ConvertFrom-Json); $a=Get-Acl -LiteralPath $p; @{protected=$a.AreAccessRulesProtected; count=@($a.Access).Count; owner=$a.Owner}|ConvertTo-Json -Compress"],
    { input: JSON.stringify(prod.file), encoding: "utf8", windowsHide: true }));
    assert.equal(acl.protected, true); assert.equal(acl.count, 1);
  } else {
    assert.equal((await stat(location)).mode & 0o777, 0o700);
    assert.equal((await stat(prod.file)).mode & 0o777, 0o600);
  }
  const repo = path.join(base, "repo"); await mkdir(path.join(repo, ".git"), { recursive: true });
  await assert.rejects(new ConfigStore(environment(), path.join(repo, "config")).save(fixture), /outside repositories/);
  const linked = path.join(base, "linked"); await symlink(location, linked, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(new ConfigStore(environment(), linked).read(), /symlinks/);
  await prod.clear(); assert.equal(await prod.read(), null);
});
test("environment flags cannot send production credentials to another origin", () => {
  assert.throws(() => environment({ apiUrl: "https://evil.example/api/creator/v1" }));
  assert.throws(() => environment({ apiUrl: "http://127.0.0.1/api/creator/v1" }));
  assert.throws(() => environment({ emulator: true, apiUrl: "https://evil.example/api/creator/v1" }));
  assert.throws(() => environment({ emulator: true, apiUrl: "http://token@localhost/api/creator/v1" }));
});
test("CLI login, JSON output, reads and revocation work without npm or exposed credentials", async t => {
  const config = await folder(t); let revoked = false; let calls = 0;
  const server = createServer(async (req, res) => {
    const route = new URL(req.url, "http://localhost").pathname.replace("/api/creator/v1", "");
    let data;
    if (route === "/auth/device/start") data = { deviceCode: "d".repeat(43), userCode: "0123456789ABCDEF", expiresIn: 600, interval: 5, verificationUri: "http://localhost/creator-access" };
    else if (route === "/auth/device/poll") data = { state: "authorized", ...fixture };
    else {
      assert.equal(req.headers.authorization, `Bearer ${token}`); calls++;
      if (route === "/me") data = { uid: "owner", sessionId, capabilities: { upload: true },
        operationAccess: { updateCreatorProfile: { eligible: false, missingRoleSets: [["self_publish"]] } } };
      else if (route === `/auth/sessions/${sessionId}` && req.method === "DELETE") { revoked = true; data = { revoked }; }
      else if (route === "/sources") data = { items: [{ sourceId: "game" }], nextCursor: null };
      else if (route === "/profile" && req.method === "GET") data = { uid: "owner", profileSlug: "studio" };
      else if (route === "/tags" && req.method === "GET") data = { items: [{ slug: "arcade" }], nextCursor: null };
      else { res.statusCode = 404; data = {}; }
    }
    res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ apiVersion: "v1", data }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/creator/v1`;
  const flags = ["--json", "--emulator", "--api-url", base];
  const login = await cli(["auth", "login", "--label", "Terminal with spaces", ...flags], config);
  assert.equal(login.code, 0, login.stderr); assert.equal(JSON.parse(login.stdout).data.uid, "owner");
  assert(login.stderr.includes("0123456789ABCDEF")); assert(![login.stdout, login.stderr].some(value => value.includes(token) || value.includes("d".repeat(43))));
  const stored = new ConfigStore(environment({ emulator: true, apiUrl: base }), config);
  assert.equal(JSON.parse(await readFile(stored.file)).token, token);
  const account = await cli(["account", "get", ...flags], config);
  assert.deepEqual(JSON.parse(account.stdout).data.operationAccess.updateCreatorProfile.missingRoleSets, [["self_publish"]]);
  const listed = await cli(["sources", "list", ...flags], config);
  assert.equal(listed.code, 0, listed.stdout + listed.stderr);
  assert.equal(JSON.parse(listed.stdout).data.items[0].sourceId, "game");
  const profile = await cli(["profile", "get", ...flags], config);
  assert.equal(profile.code, 0, profile.stdout + profile.stderr);
  assert.equal(JSON.parse(profile.stdout).data.profileSlug, "studio");
  const tags = await cli(["tags", "list", "--limit", "1", ...flags], config);
  assert.deepEqual(JSON.parse(tags.stdout).data.items, [{ slug: "arcade" }]);
  assert.equal((await cli(["auth", "logout", ...flags], config)).code, 0);
  assert.equal(revoked, true); assert.equal(await stored.read(), null); assert.equal(calls, 10);
  assert.equal((await cli(["auth", "status", ...flags], config)).code, 3);
});
test("client refuses redirects and detects account mismatch without leaking credentials", async t => {
  let destinationHit = false;
  const server = createServer((req, res) => {
    if (req.url.endsWith("/redirect")) { res.writeHead(302, { Location: "/destination" }); res.end(); }
    else if (req.url.endsWith("/destination")) { destinationHit = true; res.end(); }
    else res.end(JSON.stringify({ apiVersion: "v1", data: { uid: "wrong", sessionId } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const client = new CreatorClient(environment({ emulator: true, apiUrl: `http://127.0.0.1:${server.address().port}/api/creator/v1` }), fixture);
  await assert.rejects(client.request("/redirect"), { code: "unavailable" }); assert.equal(destinationHit, false);
  await assert.rejects(client.identity(), { code: "account_changed" });
});
test("logout clears definitively invalid credentials but retains ambiguous failures; identity mismatch blocks dispatch", async t => {
  const config = await folder(t); let mode = "mismatch"; let mutations = 0;
  const server = createServer((req, res) => {
    if (!req.url.endsWith("/me")) mutations++;
    if (mode === "mismatch") res.end(JSON.stringify({ apiVersion: "v1", data: { uid: "other", sessionId } }));
    else { res.statusCode = mode === "expired" ? 401 : 503;
      res.end(JSON.stringify({ apiVersion: "v1", error: { code: mode === "expired" ? "unauthenticated" : "unavailable", message: "Test failure", retryable: false } })); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/creator/v1`, flags = ["--json", "--emulator", "--api-url", base];
  const store = new ConfigStore(environment({ emulator: true, apiUrl: base }), config); await store.save(fixture);
  assert.equal((await cli(["sources", "list", ...flags], config)).code, 3);
  assert.equal((await cli(["auth", "logout", ...flags], config)).code, 3); assert.equal(mutations, 0);
  mode = "unavailable"; assert.equal((await cli(["auth", "logout", ...flags], config)).code, 1); assert(await store.read());
  mode = "expired"; assert.equal((await cli(["auth", "logout", ...flags], config)).code, 0); assert.equal(await store.read(), null);
});
test("login deadline aborts a delayed poll and never persists a late credential", async t => {
  const config = await folder(t); let pollSeen = false;
  const server = createServer((req, res) => {
    if (req.url.endsWith("/start")) res.end(JSON.stringify({ apiVersion: "v1", data: { deviceCode: "d".repeat(43), userCode: "0123456789ABCDEF", expiresIn: 600, interval: 5, verificationUri: "http://localhost/creator-access" } }));
    else { pollSeen = true; const timer = setTimeout(() => res.end(JSON.stringify({ apiVersion: "v1", data: { state: "authorized", ...fixture } })), 10000); res.on("close", () => clearTimeout(timer)); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/creator/v1`;
  const start = Date.now(); const result = await cli(["auth", "login", "--wait", "6", "--json", "--emulator", "--api-url", base], config);
  assert.equal(result.code, 5); assert.equal(pollSeen, true); assert(Date.now() - start < 9000);
  assert.equal(await new ConfigStore(environment({ emulator: true, apiUrl: base }), config).read(), null);
});
