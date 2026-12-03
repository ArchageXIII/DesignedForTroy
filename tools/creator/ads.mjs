import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { open, link, unlink } from "node:fs/promises";
import { transferFile, ExpiredTransfer } from "./transfer.mjs";

const identifier = value => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,199}$/.test(value)) throw new Error("Supply a valid source, version and upload ID.");
  return value;
};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export async function readAd(location) {
  const file = await open(location, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !/\.zip$/i.test(location) || stat.size < 1 || stat.size > 4500000) throw new Error("Choose a playable ZIP up to 4,500,000 bytes.");
    const bytes = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== stat.size) throw new Error("The playable ZIP changed. Select it again.");
    return { blob: new Blob([bytes.subarray(0, size)]), sha256: digest(bytes.subarray(0, size)), size, fileName: path.basename(location) };
  } finally { await file.close(); }
}
export async function pushAd(client, sourceId, versionId, sessionId, location, expectedHash) {
  const file = await readAd(location);
  if (expectedHash && expectedHash !== file.sha256) throw new Error("Select the playable ZIP saved in the transfer journal.");
  const root = `/sources/${identifier(sourceId)}/versions/${identifier(versionId)}/playable-ad/${identifier(sessionId)}`;
  const post = (action, body = {}) => client.request(root + "/" + action, { method: "POST", body, timeout: 540000 });
  const { state } = await post("begin", { size: file.size, sha256: file.sha256, fileName: file.fileName });
  if (["preparing", "active"].includes(state)) {
    let issued = await post("grant");
    const send = async () => { if (issued.uri !== null) await transferFile(issued.uri, file.blob, client.environment); };
    try { await send(); } catch (error) {
      if (!(error instanceof ExpiredTransfer)) throw error;
      issued = await post("recover"); await send();
    }
  }
  return post("complete");
}
async function downloadAd(client, root, sessionId, output) {
  const chunks = [];
  let offset = 0, size, sha256;
  do {
    const data = await client.request(root + "/" + sessionId + "/download?offset=" + offset);
    if (data.sessionId !== sessionId || data.offset !== offset || !Number.isSafeInteger(data.size) || data.size < 1 || data.size > 4500000 ||
      !/^[a-f0-9]{64}$/.test(data.sha256) || typeof data.base64 !== "string" || (offset && (size !== data.size || sha256 !== data.sha256))) throw new Error("The accepted ad changed.");
    size = data.size; sha256 = data.sha256;
    const bytes = Buffer.from(data.base64, "base64");
    if (!bytes.length || bytes.length > size - offset) throw new Error("Invalid playable ZIP response.");
    chunks.push(bytes); offset += bytes.length;
  } while (offset < size);
  const zip = Buffer.concat(chunks);
  if (digest(zip) !== sha256) throw new Error("Playable ZIP verification failed.");
  const temporary = path.join(path.dirname(path.resolve(output)), ".troy-ad-" + randomUUID());
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(zip); await file.close(); await link(temporary, output);
  } finally { try { await file.close(); } finally { await unlink(temporary); } }
  return { output: path.resolve(output), sessionId, size, sha256 };
}
export async function adCommand(client, words) {
  const [, action, sourceId, versionId, sessionId, location] = words;
  const root = `/sources/${identifier(sourceId)}/versions/${identifier(versionId)}/playable-ad`;
  if (words.length === 4 && action === "status") return client.request(root);
  if (words.length === 4 && action === "cleanup") return client.request(root + "/cleanup", { method: "POST", body: {} });
  identifier(sessionId);
  if (words.length === 6 && ["push", "resume"].includes(action)) return pushAd(client, sourceId, versionId, sessionId, location);
  if (words.length === 6 && action === "download") return downloadAd(client, root, sessionId, location);
  if (words.length === 5 && ["remove", "cancel"].includes(action)) return client.request(root + "/" + sessionId + "/" + action, { method: "POST", body: {}, timeout: 540000 });
  throw new Error("Check ads command arguments with --help.");
}
