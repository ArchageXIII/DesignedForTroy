export class ExpiredTransfer extends Error {}
const chunkBytes = 8 * 1024 * 1024;

// This capability can write only its reserved object. The Creator bearer
// credential belongs exclusively on the Creator API origin.
export async function transferFile(uri, file, environment, onProgress = () => {}) {
  const local = environment.name === "emulator";
  let url;
  try { url = new URL(uri); } catch { throw new Error("Invalid upload grant."); }
  const path = /^\/upload\/storage\/v1\/b\/([A-Za-z0-9._-]+)\/o$/.exec(url.pathname);
  if (!path || url.username || url.password || url.hash || !url.searchParams.get("upload_id") ||
      !/^(?:upload|profile)-inbox\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url.searchParams.get("name")) ||
      (local ? url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) :
        url.origin !== "https://storage.googleapis.com")) throw new Error("Invalid upload grant.");
  if (local) { url.pathname = `/v0/b/${path[1]}/o`; url.searchParams.delete("uploadType"); }
  let offset = 0, checking = true, stalled = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + chunkBytes);
    const headers = local ? { "X-Goog-Upload-Command": checking ? "query" : end === file.size ? "upload, finalize" : "upload",
      ...(!checking ? { "X-Goog-Upload-Offset": String(offset) } : {}) } :
      { "Content-Range": checking ? `bytes */${file.size}` : `bytes ${offset}-${end - 1}/${file.size}` };
    let response;
    // GCS uses 308 for resumable progress. Read Range and always reuse the original grant URL.
    try { response = await fetch(url, { method: local ? "POST" : "PUT", redirect: local ? "error" : "manual", headers,
      body: checking ? Buffer.alloc(0) : file.slice(offset, end), signal: AbortSignal.timeout(90000) }); }
    catch { throw new Error("File transfer interrupted. Resume the saved upload."); }
    await response.body?.cancel();
    if ([401, 403, 404, 410].includes(response.status) || response.headers.get("x-goog-upload-status") === "cancelled") {
      throw new ExpiredTransfer("The file grant expired.");
    }
    if (local ? response.ok && response.headers.get("x-goog-upload-status") === "final" : [200, 201].includes(response.status)) {
      onProgress(file.size); return;
    }
    const active = local ? response.ok && response.headers.get("x-goog-upload-status") === "active" : response.status === 308;
    if (!active) throw new Error("The upload service could not confirm transfer. Resume the saved upload.");
    const range = response.headers.get("range");
    const next = local ? Number(response.headers.get("x-goog-upload-size-received") ?? 0) :
      range === null ? 0 : Number(/^bytes=0-(\d+)$/.exec(range)?.[1]) + 1;
    if (!Number.isSafeInteger(next) || next < 0 || next >= file.size) throw new Error("Invalid transfer offset.");
    if (next > offset) stalled = 0;
    else if (++stalled > 5) throw new Error("File transfer stalled. Resume the saved upload.");
    checking = !checking && next <= offset;
    if (next >= offset || !checking) offset = next;
    onProgress(offset);
  }
}
