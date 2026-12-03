import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGameInformation } from "../tools/game-information.mjs";

test("validate the upload manifest before contacting TROY", async t => {
  const folder = await mkdtemp(join(tmpdir(), "troy-listing-"));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const path = join(folder, "troy-game.json");
  const info = {schemaVersion:1, summary:"<b>literal</b>", howToPlay:"Match pairs.", controls:{touch:"Tap two tiles."}};
  await writeFile(path, JSON.stringify(info));
  assert.deepEqual(await readGameInformation(folder), info);
  await writeFile(path, JSON.stringify({...info, supportedDevices:["tablet", "phone"]}));
  assert.deepEqual((await readGameInformation(folder)).supportedDevices, ["phone", "tablet"]);
  await writeFile(path, JSON.stringify({...info, supportedDevices:["desktop"]}));
  await assert.rejects(readGameInformation(folder, { checkControls: true }), /keyboard or mouse/);
  for (const bad of [Buffer.alloc(16385, 32), "{", JSON.stringify({...info, controls:{}}),
    JSON.stringify({...info, schemaVersion:2}), JSON.stringify({...info, author:"unknown"}),
    ...[[], ["unknown"], ["tablet","tablet"], null].map(supportedDevices => JSON.stringify({...info, supportedDevices})),
    JSON.stringify({...info, controls:{keyboard:" "}})]) {
    await writeFile(path, bad);
    await assert.rejects(readGameInformation(folder));
  }
});
