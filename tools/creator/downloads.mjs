import { randomUUID } from "node:crypto";
import { lstat, open, link, unlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { crc32, createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import policy from "../../bundle-policy.json" with { type: "json" };

const max32 = 0xffffffff;
function archiveName(value) {
  if (typeof value !== "string" || !value || /[\\:\x00-\x1f\x7f]/u.test(value) ||
    value.split("/").some(part => !part || part === "." || part === "..") || Buffer.byteLength(value) > 65535) {
    throw new Error("The server returned an unsafe ZIP entry name.");
  }
  return Buffer.from(value);
}
// Stored entries with UTF-8 names. Patch the local header once the CRC is known.
function localHeader(name, size = 0, crc = 0) {
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6);
  h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(size, 18); h.writeUInt32LE(size, 22); h.writeUInt16LE(name.length, 26);
  return h;
}
function directoryEntry(name, offset, header) {
  const large = offset >= max32, extra = Buffer.alloc(large ? 12 : 0);
  if (large) { extra.writeUInt16LE(1); extra.writeUInt16LE(8, 2); extra.writeBigUInt64LE(BigInt(offset), 4); }
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50); h.writeUInt16LE(45, 4);
  header.copy(h, 6, 4, 28); h.writeUInt16LE(large ? 45 : 20, 6);
  h.writeUInt16LE(extra.length, 30); h.writeUInt32LE(large ? max32 : offset, 42);
  return Buffer.concat([h, name, extra]);
}
function endDirectory(count, offset, size) {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Math.min(65535, count), 8);
  end.writeUInt16LE(Math.min(65535, count), 10); end.writeUInt32LE(Math.min(max32, size), 12);
  end.writeUInt32LE(Math.min(max32, offset), 16);
  if (count < 65535 && size < max32 && offset < max32) return end;
  const footer = Buffer.alloc(76);
  footer.writeUInt32LE(0x06064b50); footer.writeBigUInt64LE(44n, 4);
  footer.writeUInt16LE(45, 12); footer.writeUInt16LE(45, 14);
  footer.writeBigUInt64LE(BigInt(count), 24); footer.writeBigUInt64LE(BigInt(count), 32);
  footer.writeBigUInt64LE(BigInt(size), 40); footer.writeBigUInt64LE(BigInt(offset), 48);
  footer.writeUInt32LE(0x07064b50, 56); footer.writeBigUInt64LE(BigInt(offset + size), 64);
  footer.writeUInt32LE(1, 72);
  return Buffer.concat([footer, end]);
}
async function read(client, url) {
  for (let attempt = 0; ; attempt++) {
    try { return await client.request(url); }
    catch (error) {
      if (attempt >= 2 || !["resource-exhausted", "unavailable", "deadline-exceeded"].includes(error.code)) throw error;
      await wait(error.code === "resource-exhausted" ? 60000 : 1000);
    }
  }
}
export async function downloadZip(client, route, destination) {
  const output = path.resolve(destination);
  if (await lstat(output).catch(error => { if (error.code !== "ENOENT") throw error; })) throw new Error("Choose a new ZIP filename.");
  const { revision, filePaths, versionId } = await read(client, route);
  if (!/^[a-f0-9]{64}$/.test(revision) || !Array.isArray(filePaths) || !filePaths.length ||
    new Set(filePaths).size !== filePaths.length) throw new Error("Invalid bundle manifest.");
  const names = filePaths.map(archiveName);
  const temporary = path.join(path.dirname(output), ".troy-download-" + randomUUID());
  const file = await open(temporary, "wx", 0o600);
  let position = 0, totalBytes = 0;
  async function write(bytes, start) {
    let sent = 0;
    while (sent < bytes.length) {
      const { bytesWritten } = await file.write(bytes, sent, bytes.length - sent, start + sent);
      if (!bytesWritten) throw new Error("The ZIP could not be written.");
      sent += bytesWritten;
    }
  }
  const append = async bytes => { await write(bytes, position); position += bytes.length; };
  try {
    const directory = [];
    for (const [index, name] of names.entries()) {
      const start = position;
      await append(localHeader(name)); await append(name);
      let offset = 0, generation, size, encoding, crc = 0, decoded = 0;
      async function getChunk() {
        const q = new URLSearchParams({ revision, index: String(index), offset: String(offset) });
        if (generation) q.set("generation", generation);
        const chunk = await read(client, route + "?" + q);
        if (chunk.index !== index || chunk.offset !== offset || chunk.revision !== revision ||
          !Number.isSafeInteger(chunk.size) || chunk.size < 0 || chunk.size >= max32 || typeof chunk.base64 !== "string" ||
          typeof chunk.generation !== "string" || !/^\d{1,25}$/.test(chunk.generation) ||
          !["identity", "gzip"].includes(chunk.encoding) ||
          (generation && (chunk.generation !== generation || chunk.size !== size || chunk.encoding !== encoding))) throw new Error("The file changed during download.");
        size = chunk.size; generation = chunk.generation; encoding = chunk.encoding;
        const bytes = Buffer.from(chunk.base64, "base64");
        if (bytes.toString("base64") !== chunk.base64 || (!bytes.length && size) || bytes.length > size - offset) throw new Error("Invalid file data.");
        offset += bytes.length;
        return bytes;
      }
      const first = await getChunk();
      async function* chunks() {
        yield first;
        while (offset < size) yield await getChunk();
      }
      const consume = async stream => {
        for await (const bytes of stream) {
          decoded += bytes.length;
          if (decoded >= policy.maxFileBytesExclusive) throw new Error("The decoded file exceeds the game bundle limit.");
          await append(bytes);
          crc = crc32(bytes, crc);
        }
      };
      if (encoding === "gzip") await pipeline(chunks(), createGunzip(), consume);
      else await consume(chunks());
      totalBytes += decoded;
      const header = localHeader(name, decoded, crc);
      await write(header, start);
      directory.push(directoryEntry(name, start, header));
    }
    if ((await read(client, route)).revision !== revision) throw new Error("The bundle changed during download.");
    const start = position;
    for (const entry of directory) await append(entry);
    await append(endDirectory(names.length, start, position - start));
    await file.sync(); await file.close();
    await link(temporary, output);
    return { versionId, fileCount: names.length, bytes: totalBytes, output };
  } finally {
    try { await file.close(); } finally { await unlink(temporary); }
  }
}
