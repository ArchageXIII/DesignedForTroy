import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { inspectBundle } from "../tools/creator/bundle.mjs";
import { transferFile } from "../tools/creator/transfer.mjs";
import { zip } from "../scripts/build-kit.mjs";
import { downloadZip } from "../tools/creator/downloads.mjs";

test("ZIP download pins chunks, includes empty files and removes partial output on failure", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "TROY downloaded ZIP "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = path.join(root, "game.zip"), revision = "a".repeat(64);
  const manifest = { filePaths: ["index.html", "assets/empty.js"], versionId: "version", revision };
  let change = true;
  const client = { async request(url) {
    if (!url.includes("?")) return manifest;
    const q = new URLSearchParams(url.split("?")[1]);
    const offset = Number(q.get("offset")), index = Number(q.get("index"));
    assert.equal(q.get("revision"), revision);
    if (offset) assert.equal(q.get("generation"), "100");
    return { index, offset, size: index ? 0 : 4, encoding: "identity", generation: change && offset ? "101" : "100",
      base64: Buffer.from(index ? "" : offset ? "me" : "ga").toString("base64"), revision };
  } };
  await assert.rejects(downloadZip(client, "/download", output), /changed/);
  assert.deepEqual(await readdir(root), []);
  change = false;
  assert.equal((await downloadZip(client, "/download", output)).fileCount, 2);
  assert((await readFile(output)).includes(Buffer.from("game")));
  const { manifest: archive } = await inspectBundle([output]);
  assert.deepEqual(archive.entries, [{ relativePath: "assets/empty.js", size: 0 }, { relativePath: "index.html", size: 4 }]);
  await assert.rejects(downloadZip(client, "/download", output), /new ZIP filename/);
  const corrupt = { async request(url) {
    if (!url.includes("?")) return manifest;
    return { index: 0, offset: 0, size: 4, generation: "1", encoding: "gzip",
      base64: Buffer.from("junk").toString("base64"), revision };
  } };
  await assert.rejects(downloadZip(corrupt, "/download", path.join(root, "corrupt.zip")));
  assert.deepEqual(await readdir(root), ["game.zip"]);
});

test("folder, loose files and wrapped ZIP use the same accepted entry paths", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "TROY bundle selection "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "game"); await mkdir(folder);
  const files = [["index.html", Buffer.from("<title>Game</title>")], ["main.js", Buffer.from("void 0")]];
  for (const [name, bytes] of files) await writeFile(path.join(folder, name), bytes);
  const zipPath = path.join(root, "game.zip");
  await writeFile(zipPath, zip(files));
  const [a, b, c] = await Promise.all([[folder], files.map(([name]) => path.join(folder, name)).reverse(), [zipPath]].map(inspectBundle));
  assert.deepEqual(a.manifest.entries, b.manifest.entries);
  assert.deepEqual(a.manifest.entries, c.manifest.entries);
  assert.equal(a.manifest.contentIdentity, b.manifest.contentIdentity);
  assert.equal(c.manifest.kind, "archive");
  assert.equal(c.entryFile, "index.html");
  await writeFile(path.join(folder, "main.js"), "void 1");
  assert.notEqual((await inspectBundle([folder])).manifest.contentIdentity, a.manifest.contentIdentity);
  await writeFile(zipPath, zip([...files, ["INDEX.HTML", Buffer.from(".")]]));
  await assert.rejects(inspectBundle([zipPath]), /Duplicate/);
  await writeFile(zipPath, zip([["../index.html", Buffer.from(".")]]));
  await assert.rejects(inspectBundle([zipPath]), /relative path/);
});
test("transfer client refuses unrelated destinations before reading a file", async () => {
  await assert.rejects(transferFile("https://example.test/upload", new Blob(["game"]), { name: "production" }), /Invalid upload grant/);
});

test("resumed multi-chunk transfers follow the confirmed byte range without forwarding credentials", async t => {
  const chunk = 8 * 1024 * 1024;
  const payload = new Blob([new Uint8Array(chunk + 16)]);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.redirect, "manual");
    assert.equal(new Headers(options.headers).has("Authorization"), false);
    const range = options.headers["Content-Range"];
    switch (++requests) {
      case 1:
        assert.equal(range, "bytes */" + payload.size);
        return new Response(null, { status: 308, headers: { Range: "bytes=0-7" } });
      case 2:
        assert.equal(range, `bytes 8-${chunk + 7}/${payload.size}`);
        assert.equal(options.body.size, chunk);
        return new Response(null, { status: 308, headers: { Range: "bytes=0-" + (chunk + 7) } });
      default:
        assert.equal(range, `bytes ${chunk + 8}-${payload.size - 1}/${payload.size}`);
        assert.equal(options.body.size, 8);
        return new Response(null, { status: 200 });
    }
  });
  await transferFile("https://storage.googleapis.com/upload/storage/v1/b/test/o?name=upload-inbox/owner/session/grant&upload_id=test", payload, { name: "production" });
  assert.equal(requests, 3);
});

test("production transfers read HTTP 308 progress and never follow Location", async t => {
  const grant = "https://storage.googleapis.com/upload/storage/v1/b/test/o?name=upload-inbox/owner/session/grant&upload_id=test";
  let status = 308;
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push([req.url, req.headers["content-range"], Buffer.concat(chunks).toString()]);
    if (req.url !== "/session") { res.writeHead(400).end(); return; }
    if (req.headers["content-range"] === "bytes */4") {
      res.writeHead(status, { Location: "/elsewhere" }).end();
    } else {
      res.writeHead(200).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const transport = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(url.href, grant);
    return transport("http://127.0.0.1:" + server.address().port + "/session", options);
  });
  const send = () => transferFile(grant, new Blob(["game"]), { name: "production" });
  await send();
  assert.deepEqual(requests, [["/session", "bytes */4", ""], ["/session", "bytes 0-3/4", "game"]]);
  requests.length = 0;
  status = 307;
  await assert.rejects(send(), /could not confirm transfer/);
  assert.deepEqual(requests, [["/session", "bytes */4", ""]]);
});
