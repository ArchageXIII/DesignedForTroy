# DesignedForTroy agent instructions

When maintaining this toolkit, keep the work on the currently checked-out
branch. Create or switch branches, add a separate worktree or use a detached
checkout only when the user explicitly asks.

Ship a factual root `troy-game.json` for every game. Reassess its instructions
and controls whenever you change gameplay, including during refinement.
Declare tested device targets. Verify touch-only play on phone and tablet and
the documented keyboard or mouse path in the bounded desktop player.
Run `node tools/troy.mjs information validate GAME_FOLDER` on the final bundle.

For Creator uploads, inspect the final folder or ZIP, preserve its original
credits, and keep the transfer journal outside the bundle. Reuse that journal
after a restart. Open the returned version with `previews open` and inspect its
playable entry and splash. Inspect capture recovery with `captures status`.
For an artwork edit, read `artwork status` and save the revision and edit ID.
Reuse both to resume the same image transfer or recover a lost edit response.
Keep the short-lived URLs out of public listings.
A replacement uses the existing source ID and a fresh
journal. Compare the imported and saved listing on the returned version.
See the [Creator CLI examples](creator-api.md#upload-or-replace-a-bundle).
For publication, save a request ID for each intended release and inspect its
status until the selected version is live. Replacements retain the game ID
and URL. Follow the [release example](creator-api.md#publish-a-release).

For remix work, inspect the published version with `remix-sources get` and
recover the owner’s workspace with `planner-sessions`, `remix-jobs` and `remixes`.
Use the current run and revision for planner steps. Keep a stable turn ID when
retrying text and use the server transport for voice. Keep a stable build ID
for interrupted starts and retries. Poll the accepted job until it returns the
generated project and version IDs.
Compare the generated and saved listing before changing the working version.
Use the project’s current version and a stable edit ID for save, activate and prepare.
Read the version’s listing revision for instructions and targets, and its details
revision for credits, consent and discovery tags.

Every game developed for TROY must integrate the TROY Game API and implement
working lifecycle handling: pause/resume, input cleanup, and gesture-gated audio.
Games with meaningful progress or preferences must implement API storage.
Capture integration is recommended. These requirements cover humans and agents,
starters and engine adapters, new games, replacements and remixes. SDK import alone
does not satisfy them. Preserve existing published-game compatibility until replacement.

Follow assets.md's embedded-play contract: keep host navigation visible within
the supplied viewport. No fullscreen (including ancestors), iframe permission
tampering or parent-capability bypasses; no pointer/orientation lock, popups,
top navigation, modal/beforeunload traps or browser downloads in uploaded games.
Use responsive layout and declared orientation, preserve permitted sensors, and
handle denied/unsupported optional APIs without aborting play. Pointer release
must not clear held keys; lifecycle inactive must clear all transient input.

Read README.md, overview.md, lifecycle.md, storage.md, assets.md and testing.md
before implementation. Read engines.md for engine adapters and remixability.md
for remixes. Keep opening dependencies small and defer later content. Report
startup dependencies, deferred triggers and measured first-play results.

This repository contains public toolkit material only. Never copy private TROY
source, staff guides, credentials, config, or application history here. The
provenance file records deliberately selected public inputs. Do not modify the
upstream TROY checkout during toolkit work.

Preserve `/shared/troy-game-api-v1.js` in games. tools/troy-game-api-v1.js and
bundle-policy.json are byte-identical supported snapshots: update them only from
a reviewed upstream revision using UPDATING.md. Documentation is canonical here.
Preserve public MCP tool names and resource identifiers. Read bundled documents
through an explicit allowlist; never expose arbitrary file reads or private topics.

Node 22+ only; ordinary starter, harness and MCP operation must require no npm
install, secrets, credentials, Firebase, or sibling repository. Avoid dependencies.
Keep root and extracted-kit commands identical. Do not add hosted MCP, npm
publishing, or another website.

Run `node scripts/test.mjs` and `node scripts/build-kit.mjs --check` after changes.
Use the Codex in-app Browser (`iab`) for UI smoke and screenshots. Record URL,
authentication/account label, visible proof and relevant console errors. Distinguish
local harness tests from uploaded preview, capture worker and physical-device
proof. Do not automatically reload active gameplay.

When required tooling fails, pause dependent work, diagnose the cause, and report
the exact failure. Continue independent work. Do not bypass tools, browser or
permissions without explicit user agreement.

Use GitHub CLI (`gh`) as the primary path for authorized GitHub operations in
this repository, including PR creation, updates and checks. Do not try the
GitHub connector first or deliberately reproduce its known integration-permission
failure. Use the connector only when the user explicitly requests it. Verify
the active CLI account and target repository before writes.
This repository preference does not change global plugin settings, credentials,
OAuth/token scopes or access permissions. CLI success does not repair connector
permissions. If `gh` fails, diagnose and report the failure under the tooling
policy above; this preference does not authorize switching tools for other
failures, new access, merges or deployments.

Use a `codex/` branch and a reviewable PR. Never merge/fast-forward main or deploy
without the user's explicit instruction for that action. Report commits, tests, evidence and limitations.
