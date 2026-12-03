import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import path from "node:path";
import { crc32 } from "node:zlib";
import policy from "../../bundle-policy.json" with { type: "json" };

const sha = value => createHash("sha256").update(value).digest("hex");
const chunkBytes = 8 * 1024 * 1024;
const bytes = async (blob, start, end) => Buffer.from(await blob.slice(start, end).arrayBuffer());
const supported = name => {
  const base = name.split("/").at(-1), dot = base.lastIndexOf(".");
  const ext = dot === -1 ? "" : base.slice(dot + 1).toLowerCase();
  return ext ? Object.hasOwn(policy.contentTypes, ext) : policy.extensionlessAllowed;
};
const utf8 = new TextDecoder("utf-8", { fatal: true });
// The ZIP specification uses IBM code page 437 when the UTF-8 flag is absent.
const cp437 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
function safePath(raw) {
  const name = raw.replace(/^(?:\.\/)+/, "").normalize("NFC");
  if (!name || /[\\\x00-\x1f\x7f]/u.test(name) || /^[a-z]:/i.test(name) ||
    name.split("/").some(part => !part || part === "." || part === "..") || Buffer.byteLength(name) > policy.maxArchivePathBytes) {
    throw new Error("The bundle contains an invalid relative path.");
  }
  return name;
}
function zipNumber(buffer, offset) {
  const number = Number(buffer.readBigUInt64LE(offset));
  if (!Number.isSafeInteger(number)) throw new Error("ZIP value exceeds the supported range.");
  return number;
}
async function archiveEntries(file) {
  if (file.size < 22 || file.size >= policy.maxArchiveBytesExclusive) throw new Error("Choose a ZIP smaller than 250 MiB.");
  const tail = await bytes(file, Math.max(0, file.size - 65557), file.size);
  let eocd = tail.length - 22;
  while (eocd >= 0 && !(tail.readUInt32LE(eocd) === 0x06054b50 && eocd + 22 + tail.readUInt16LE(eocd + 20) === tail.length)) eocd--;
  if (eocd < 0 || tail.readUInt32LE(eocd + 4) !== 0) throw new Error("Choose a single-volume ZIP archive.");
  let count = tail.readUInt16LE(eocd + 10), size = tail.readUInt32LE(eocd + 12), offset = tail.readUInt32LE(eocd + 16);
  if (count === 65535 || size === 0xffffffff || offset === 0xffffffff) {
    const end = file.size - tail.length + eocd;
    const locator = await bytes(file, end - 20, end);
    if (locator.length !== 20 || locator.readUInt32LE() !== 0x07064b50 || locator.readUInt32LE(16) !== 1) throw new Error("Invalid ZIP64 directory.");
    const pos = zipNumber(locator, 8), record = await bytes(file, pos, pos + 56);
    if (record.length !== 56 || record.readUInt32LE() !== 0x06064b50 || record.readBigUInt64LE(16) !== 0n) throw new Error("Invalid ZIP64 directory.");
    count = zipNumber(record, 32); size = zipNumber(record, 40); offset = zipNumber(record, 48);
  }
  if (!count || count > policy.maxArchiveEntryCount || offset + size > file.size) throw new Error("Invalid ZIP directory size or entry count.");
  const directory = await bytes(file, offset, offset + size);
  const entries = [];
  let pos = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > directory.length || directory.readUInt32LE(pos) !== 0x02014b50) throw new Error("Invalid ZIP entry.");
    const flags = directory.readUInt16LE(pos + 8), attr = directory.readUInt32LE(pos + 38);
    let length = directory.readUInt32LE(pos + 24);
    const nameEnd = pos + 46 + directory.readUInt16LE(pos + 28), extraEnd = nameEnd + directory.readUInt16LE(pos + 30);
    const end = extraEnd + directory.readUInt16LE(pos + 32);
    if (end > directory.length || flags & 1 || (attr >>> 28) === 10) throw new Error("Invalid, encrypted or linked ZIP entry.");
    const raw = directory.subarray(pos + 46, nameEnd);
    let name = flags & 2048 ? utf8.decode(raw) : Array.from(raw, byte => byte < 128 ? String.fromCharCode(byte) : cp437[byte - 128]).join("");
    for (let j = nameEnd; j < extraEnd;) {
      if (j + 4 > extraEnd) throw new Error("Invalid ZIP extra field.");
      const tag = directory.readUInt16LE(j), len = directory.readUInt16LE(j + 2);
      j += 4;
      if (j + len > extraEnd) throw new Error("Invalid ZIP extra field.");
      if (tag === 1 && length === 0xffffffff && len >= 8) length = zipNumber(directory, j);
      if (tag === 0x7075 && len >= 5 && directory[j] === 1 && directory.readUInt32LE(j + 1) === crc32(raw)) name = utf8.decode(directory.subarray(j + 5, j + len));
      j += len;
    }
    if (!name.endsWith("/")) entries.push({ relativePath: safePath(name), size: length });
    pos = end;
  }
  while (entries.length && entries.every(e => e.relativePath.includes("/") && e.relativePath.split("/")[0] === entries[0].relativePath.split("/")[0])) {
    for (const e of entries) e.relativePath = e.relativePath.slice(e.relativePath.indexOf("/") + 1);
  }
  return entries;
}

export async function inspectBundle(locations) {
  if (!locations.length) throw new Error("Choose a game folder, a ZIP, or loose game files.");
  let archive = null;
  const found = [];
  async function visit(location, relativePath, top) {
    const stat = await lstat(location);
    if (stat.isSymbolicLink()) throw new Error("Choose ordinary game files without symbolic links.");
    if (stat.isDirectory()) {
      if (top && locations.length > 1) throw new Error("Choose one folder or a selection of loose files.");
      for await (const item of await opendir(location)) {
        if (item.isDirectory() && item.name === ".git") continue;
        await visit(path.join(location, item.name), top ? item.name : relativePath + "/" + item.name, false);
      }
    } else if (stat.isFile()) {
      const file = await openAsBlob(location);
      if (top && locations.length === 1 && /\.zip$/i.test(location)) {
        archive = file;
        found.push(...await archiveEntries(file));
      } else {
        found.push({ relativePath: safePath(relativePath), size: file.size, file });
      }
      if (found.length > policy.maxArchiveEntryCount) throw new Error("Too many bundle entries.");
    } else throw new Error("Choose ordinary game files.");
  }
  for (const name of locations) await visit(name, path.basename(name), true);
  let expandedBytes = 0, manifestBytes = 0;
  const seen = new Set(), skippedPaths = [], entries = [], files = new Map();
  for (const entry of found.sort((a, b) => a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0)) {
    const { relativePath, size } = entry, key = relativePath.toLowerCase();
    if (seen.has(key)) throw new Error("Duplicate file path in the upload.");
    seen.add(key);
    expandedBytes += size;
    if (size >= policy.maxFileBytesExclusive || expandedBytes > policy.maxArchiveUncompressedBytes) throw new Error("Bundle exceeds the upload size limit.");
    if (!supported(relativePath)) { skippedPaths.push(relativePath); continue; }
    manifestBytes += Buffer.byteLength(relativePath) + 1;
    entries.push({ relativePath, size });
    if (!archive) files.set(relativePath, entry.file);
  }
  if (entries.length > policy.maxArchiveFileCount || manifestBytes > policy.maxArchiveManifestBytes) throw new Error("The bundle manifest is too large.");
  const indexes = entries.filter(e => /(?:^|\/)index\.html$/i.test(e.relativePath));
  if (!indexes.length) throw new Error("Include an index.html entry file.");
  if (archive) files.set("bundle.zip", archive);
  const identities = [];
  for (const [name, file] of files) {
    const chunks = [];
    for (let pos = 0; pos < file.size; pos += chunkBytes) chunks.push(sha(await bytes(file, pos, pos + chunkBytes)));
    identities.push([name, file.size, chunks]);
  }
  const contentIdentity = sha(JSON.stringify(["troy-upload-v1", chunkBytes, identities]));
  const entryFile = (indexes.find(e => e.relativePath.toLowerCase() === "index.html") ?? indexes[0]).relativePath;
  return { files, entryFile, skippedPaths, manifest: { kind: archive ? "archive" : "folder", entries, archiveBytes: archive?.size ?? null, contentIdentity } };
}
