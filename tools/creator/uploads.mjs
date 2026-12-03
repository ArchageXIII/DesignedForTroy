import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { inspectBundle } from "./bundle.mjs";
import { ExpiredTransfer, transferFile } from "./transfer.mjs";
import { CreatorError } from "./client.mjs";

const id = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,199}$/.test(value);
const statusStates = ["promoted", "expanded", "settling", "settlement_ready", "settled"];
function manifestPages(entries) {
  const pages = [];
  let page = [], size = 0;
  for (const entry of entries) {
    const length = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (page.length && (size + length > 58000 || page.length >= 256)) { pages.push(page); page = []; size = 0; }
    page.push(entry); size += length;
  }
  if (page.length) pages.push(page);
  return pages;
}
function routeFor(record) {
  if (![record.sourceId, record.versionId, record.sessionId].every(id)) throw new Error("Invalid transfer journal identifiers.");
  return `/sources/${record.sourceId}/versions/${record.versionId}/uploads/${record.sessionId}`;
}
async function execute({ client, record, bundle, progress }) {
  const route = routeFor(record);
  async function post(action, body = {}) {
    for (let attempt = 0; ; attempt++) {
      try { return await client.request(route + "/" + action, { method: "POST", body, timeout: 540000 }); }
      catch (error) {
        if (attempt >= 2 || error.code !== "resource-exhausted" || error.message !== "Too many attempts. Wait before trying again.") throw error;
        progress("The API request limit was reached. Resuming in one minute.");
        await delay(60000);
      }
    }
  }
  let state;
  try { state = await client.request("/uploads/" + record.sessionId); }
  catch (error) { if (error.code !== "not-found") throw error; }
  if (state && (state.sourceId !== record.sourceId || state.versionId !== record.versionId || state.contentIdentity !== record.contentIdentity)) {
    throw new Error("The saved upload does not match this source and version.");
  }
  if (state?.state === "settled") return post("finalize", record.finalization);
  if (["closing", "cancelled"].includes(state?.state)) throw new Error("This upload was cancelled. Start a new upload.");
  if (!state || ["preparing", "active"].includes(state.state)) {
    if (!bundle || record.contentIdentity !== bundle.manifest.contentIdentity) throw new Error("Select the original game files to resume this upload.");
    const { entries, ...manifest } = bundle.manifest;
    if (!state) {
      const begin = { manifest: { ...manifest, entries }, isReplacement: record.isReplacement, finalization: record.finalization };
      if (Buffer.byteLength(JSON.stringify(begin)) > 65536) {
        const pages = manifestPages(entries);
        for (const [index, page] of pages.entries()) await post("manifest-pages/" + index, { entries: page });
        begin.manifest = { ...manifest, pageCount: pages.length };
      }
      state = await post("begin", begin);
    }
    if (["preparing", "active"].includes(state.state)) {
      let lastRenewal = Date.now();
      await post("renew");
      const { grants } = await post("grants");
      if (grants.length !== bundle.files.size || new Set(grants.map(g => g.relativePath)).size !== grants.length ||
        grants.some(g => !/^[a-f0-9]{64}$/.test(g.grantId) || bundle.files.get(g.relativePath)?.size !== g.size)) {
        throw new Error("Returned file grants do not match the inspected bundle.");
      }
      for (const [index, grant] of grants.entries()) {
        if (Date.now() - lastRenewal >= 3600000) { await post("renew"); lastRenewal = Date.now(); }
        const prefix = "grants/" + grant.grantId;
        let issued = await post(prefix + "/issue");
        const transfer = async () => {
          if (issued.uri !== null) await transferFile(issued.uri, bundle.files.get(grant.relativePath), client.environment);
        };
        try { await transfer(); } catch (error) {
          if (!(error instanceof ExpiredTransfer)) throw error;
          issued = await post(prefix + "/recover"); await transfer();
        }
        progress(`Transferred ${index + 1} of ${grants.length} files.`);
      }
      state = await client.request("/uploads/" + record.sessionId);
    }
  }
  for (let step = 0; step < 3 && (["active", "verifying", "promoting", "expanding"].includes(state.state) ||
    (state.state === "promoted" && record.kind === "archive")); step++) state = await post("advance");
  if (!statusStates.includes(state.state)) throw new Error("Upload is still processing. Resume the saved upload.");
  return post("finalize", record.finalization);
}

async function transferRelease(input, adFile) {
  const { record, client } = input;
  if (adFile && !record.ad) throw new Error("This journal has no playable ad. Use ads push after the upload.");
  const result = await execute(input);
  if (!record.ad) return result;
  if (!id(record.ad.sessionId) || !/^[a-f0-9]{64}$/.test(record.ad.sha256)) throw new Error("Invalid saved ad selection.");
  if (!adFile) {
    const status = await client.request(`/sources/${record.sourceId}/versions/${record.versionId}/playable-ad`);
    const finished = status.accepted?.sessionId === record.ad.sessionId ||
      (status.candidate?.sessionId === record.ad.sessionId && status.candidate.validation?.ok === false);
    return { ...result, playableAd: finished ? status : { state: "awaiting_file", sessionId: record.ad.sessionId } };
  }
  const { pushAd } = await import("./ads.mjs");
  const playableAd = await pushAd(client, record.sourceId, record.versionId, record.ad.sessionId, adFile, record.ad.sha256);
  return { ...result, playableAd };
}
export async function uploadCommand({ words, values, client, identity, readEditFile, progress }) {
  if (words[1] === "push") {
    if (!values.journal || !values.file || words.length < 3) throw new CreatorError("usage", "Supply game files, --file release.json and --journal transfer.json.", 2);
    const locations = words.slice(2), options = await readEditFile(values.file);
    if (!options || Object.keys(options).some(k => !["title","creator","publicUrl","playOrientation","remixable","entryFile","previewFile"].includes(k)) ||
      typeof options.title !== "string" || !options.title.trim() || typeof options.creator !== "string" || !options.creator.trim()) {
      throw new CreatorError("usage", "Set title and creator in the release file and use documented release fields.", 2);
    }
    const journal = path.resolve(values.journal);
    for (const location of locations) {
      const relative = path.relative(path.resolve(location), journal);
      if (!relative || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))) {
        throw new CreatorError("usage", "Keep the transfer journal outside the game bundle.", 2);
      }
    }
    const bundle = await inspectBundle(locations);
    if (values.source && !id(values.source)) throw new CreatorError("usage", "Choose a valid source ID.", 2);
    const previous = values.source ? await client.request("/sources/" + values.source) : null;
    const sourceId = previous?.sourceId ?? randomUUID(), versionId = randomUUID(), sessionId = randomUUID();
    const finalization = { title: options.title, creator: options.creator, publicUrl: Object.hasOwn(options, "publicUrl") ? options.publicUrl : previous?.publicUrl ?? null,
      playOrientation: options.playOrientation ?? previous?.orientation ?? "portrait", remixable: options.remixable ?? previous?.remixRequested ?? false,
      entryFile: options.entryFile ?? bundle.entryFile, previewFile: options.previewFile ?? null, previewSource: options.previewFile ? "bundle" : null,
      expectedCurrentVersionId: previous?.editableVersionId ?? versionId, previousVersionId: previous?.editableVersionId ?? null,
      expectedDraftStatus: previous?.status ?? "uploading" };
    const record = { format: 1, uid: identity.uid, environment: client.environment.key, sourceId, versionId, sessionId,
      contentIdentity: bundle.manifest.contentIdentity, kind: bundle.manifest.kind, isReplacement: Boolean(previous), finalization };
    if (values["ad-file"]) {
      const { readAd } = await import("./ads.mjs");
      record.ad = { sessionId: randomUUID(), sha256: (await readAd(values["ad-file"])).sha256 };
    }
    const file = await open(journal, "wx", 0o600);
    try { await file.writeFile(JSON.stringify(record)); await file.sync(); } finally { await file.close(); }
    progress(`Upload ${sessionId}. Resume with the saved journal at ${journal}.`);
    return transferRelease({ client, record, bundle, progress }, values["ad-file"]);
  }
  if (["resume", "cancel"].includes(words[1]) && words.length >= 3) {
    const record = await readEditFile(words[2]);
    if (record.format !== 1 || record.uid !== identity.uid || record.environment !== client.environment.key) {
      throw new Error("This journal belongs to a different Creator account or environment.");
    }
    if (words[1] === "cancel") {
      const result = await client.request(routeFor(record) + "/cancel", { method: "POST", body: {} });
      if (!record.ad || result.state !== "settled") return result;
      if (!id(record.ad.sessionId)) throw new Error("Invalid saved ad upload ID.");
      const playableAd = await client.request(`/sources/${record.sourceId}/versions/${record.versionId}/playable-ad/${record.ad.sessionId}/cancel`,
        { method: "POST", body: {}, timeout: 540000 });
      return { ...result, playableAd };
    }
    return transferRelease({ client, record, progress, bundle: words.length > 3 ? await inspectBundle(words.slice(3)) : null }, values["ad-file"]);
  }
  throw new CreatorError("usage", "Choose uploads inspect, push, resume, cancel, list or get.", 2);
}
