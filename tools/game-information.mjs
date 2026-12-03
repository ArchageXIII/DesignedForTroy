import { open } from "node:fs/promises";
import { join } from "node:path";
import limits from "../game-information-limits.json" with { type: "json" };

function plainText(value, maximum) {
  if (typeof value !== "string" || !value.trim() || value.length > maximum ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value)) {
    throw new Error("Game information contains empty, oversized or invalid text.");
  }
  return value.replace(/\r\n?/g, "\n").trim();
}

export async function readGameInformation(folder, { checkControls = false } = {}) {
  const file = await open(join(folder, "troy-game.json"), "r");
  let info;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limits.fileBytes) throw new Error();
    const bytes = await file.readFile();
    if (bytes.length > limits.fileBytes) throw new Error();
    info = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("Expected a UTF-8 troy-game.json file of at most 16 KiB.");
  } finally {
    await file.close();
  }
  if (!info || Object.keys(info).some(key => !["controls", "howToPlay", "schemaVersion", "summary", "supportedDevices"].includes(key)) ||
      info.schemaVersion !== limits.schemaVersion || !info.controls || typeof info.controls !== "object" ||
      Array.isArray(info.controls) || !Object.keys(info.controls).length) throw new Error("Invalid game information schema.");
  const controls = {};
  for (const [key, value] of Object.entries(info.controls)) {
    if (!["touch","keyboard","mouse"].includes(key)) throw new Error("Unknown control type.");
    controls[key] = plainText(value, limits.controlCharacters);
  }
  const result = { schemaVersion: limits.schemaVersion, summary: plainText(info.summary, limits.summaryCharacters),
    howToPlay: plainText(info.howToPlay, limits.howToPlayCharacters), controls };
  if (Object.hasOwn(info, "supportedDevices")) {
    const targets = info.supportedDevices;
    const devices = ["phone", "tablet", "desktop"];
    if (!Array.isArray(targets) || !targets.length || targets.length > devices.length)
      throw new Error("Select one or more supported devices.");
    result.supportedDevices = devices.filter(device => targets.includes(device));
    if (result.supportedDevices.length !== targets.length) throw new Error("Choose unique phone, tablet or desktop targets.");
    if (checkControls && (targets.includes("phone") || targets.includes("tablet")) && !controls.touch)
      throw new Error("Describe the touch controls for phone and tablet play.");
    if (checkControls && targets.includes("desktop") && !controls.keyboard && !controls.mouse)
      throw new Error("Describe keyboard or mouse controls for desktop play.");
  }
  if (Buffer.byteLength(JSON.stringify(result)) > limits.fileBytes) throw new Error("Game information exceeds 16 KiB.");
  return result;
}
