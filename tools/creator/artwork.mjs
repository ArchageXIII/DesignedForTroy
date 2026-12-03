import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { CreatorError } from "./client.mjs";
import { transferFile, ExpiredTransfer } from "./transfer.mjs";

export async function artworkCommand(client, words, identifier) {
  const [, action, type, source, version, edit, expectedRevision, image] = words;
  const counts = { status: 5, "edit-status": 6, cancel: 6, select: 8, clear: 7, upload: 8 };
  if (!Object.hasOwn(counts, action) || counts[action] !== words.length || !["draft", "remix"].includes(type)) {
    throw new CreatorError("usage", "Check artwork arguments with --help.", 2);
  }
  const base = `/${type === "draft" ? "sources" : "remixes"}/${identifier(source)}/versions/${identifier(version)}/artwork`;
  if (action === "status") return client.request(base);
  const route = base + "/edits/" + identifier(edit);
  const post = (name, body = {}) => client.request(route + "/" + name, { method: "POST", body, timeout: 540000 });
  if (action === "edit-status") return client.request(route);
  if (action === "cancel") return post("cancel");
  if (!/^[a-f0-9]{64}$/.test(expectedRevision)) throw new CreatorError("usage", "Read the current artwork revision first.", 2);
  if (action !== "upload") return post("select", { expectedRevision, previewFile: action === "clear" ? null : image });
  const extension = path.extname(image).slice(1).toLowerCase();
  const info = await stat(image);
  if (!["png", "jpg", "jpeg", "webp", "svg", "gif"].includes(extension) || !info.isFile()
    || info.size < 1 || info.size >= (type === "draft" ? 50 : 10) * 1024 * 1024) {
    throw new CreatorError("usage", "Choose a supported local image within the artwork size limit.", 2);
  }
  const blob = await openAsBlob(image), digest = createHash("sha256");
  for await (const bytes of blob.stream()) digest.update(bytes);
  const result = await post("begin", { expectedRevision, extension, size: blob.size, sha256: digest.digest("hex") });
  if (result.state === "complete") return result;
  if (["active", "preparing"].includes(result.state)) {
    const transfer = async action => {
      const { uri } = await post(action);
      if (uri !== null) await transferFile(uri, blob, client.environment);
    };
    try { await transfer("grant"); }
    catch (error) { if (!(error instanceof ExpiredTransfer)) throw error; await transfer("recover"); }
  }
  return post("complete");
}
