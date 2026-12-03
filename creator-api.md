# TROY Creator API and terminal access

The **Creator API** manages your TROY account and owned game records from a
terminal. The **Game API** runs inside games and supplies lifecycle, storage and
capture integration. Never put a Creator credential in a game, browser bundle,
repository, harness configuration or MCP configuration.

Use the CLI to update a creator profile, upload or replace a game bundle, edit
its listing and artwork, open a private preview, and publish or unpublish it.
The CLI also manages playable ads, downloads, removal and remix workspaces.
Run `account get --json` to see the operations available on the connected
server. Each command uses your account's current permissions.

## Get the toolkit

Install Node 22 or newer, then clone this repository:

```sh
git clone https://github.com/ArchageXIII/DesignedForTroy.git
cd DesignedForTroy
```

Or download the [complete toolkit ZIP](dist/troy-game-dev-kit-v1.zip), extract it
and open a terminal in its root folder. The same commands work in both. No npm
installation is required.

## Sign in

From the clone or extracted kit, using Node 22 or newer:

```sh
node tools/troy.mjs auth login --label "My development terminal"
node tools/troy.mjs auth status
node tools/troy.mjs account quota --json
```

No npm installation is required. Login prints a TROY approval URL and code to
stderr. Open the URL on any machine, sign in with your existing Google-backed
TROY account, check the account, terminal label and code, then explicitly approve
or deny it. The terminal needs no inbound connection. Do not approve a code that
you did not start. Login grants no roles and accepts no developer terms.

Codes expire after ten minutes and can issue one credential. Polling respects the
server interval. `--wait 5..600` bounds the login wait; after timeout, start a new
login. Credentials expire after 30 inactive days or 90 days total. Account
disablement, Firebase session revocation, current permissions and terminal
revocation are checked by the server on each request.

Credentials live in `~/.config/troy/creator`, outside repositories. Unix uses
directory mode 0700 and file mode 0600. Windows uses a protected ACL granting
only the current account access. `TROY_CONFIG_HOME` may select a different private
directory outside any repository. Linked directories/files are rejected.
The CLI stops if it cannot enforce permissions. Never copy this directory into
the toolkit or an upload.

## Inspect your account and games

### Playable ads

Add `--ad-file path/to/playable.zip` to `uploads push` to attach a Google
release ad as soon as its game version settles. The journal retains the
selection’s SHA-256 and upload ID. Supply the same ZIP with `uploads resume`
if the transfer is interrupted.

For an existing game, choose a fresh upload ID and keep it for retries.

```sh
node tools/troy.mjs ads push SOURCE_ID VERSION_ID AD_UPLOAD_ID playable.zip --json
node tools/troy.mjs ads status SOURCE_ID VERSION_ID --json
node tools/troy.mjs ads resume SOURCE_ID VERSION_ID AD_UPLOAD_ID playable.zip --json
node tools/troy.mjs ads download SOURCE_ID VERSION_ID ACCEPTED_ID recovered-ad.zip --json
```

Use `accepted.sessionId` for downloading or removing a release. Check
`candidate.validation.issues` for a rejected ZIP. Its previous accepted ad
continues to serve. Use `ads cancel` with the pending upload ID,
`ads remove` with the accepted release ID, and `ads cleanup` when
`cleanupPending` is true. Ad access follows the current owner and upload role.

### Game bundles

Use `node tools/troy.mjs downloads draft SOURCE_ID VERSION_ID my-draft.zip` to
recover the original files in an owned, finalized version. Use `downloads remix`
with a remix project ID or `downloads published` with the live game ID and
current version. Choose a new output filename. The CLI verifies the version
and each file generation while writing the archive and checks access again
before making the finished ZIP available.

Run `node tools/troy.mjs account get --json` before selecting a workflow.
`operationAccess` is keyed by the OpenAPI operation ID. If `eligible` is false,
each list in `missingRoleSets` gives one way to satisfy the role requirement.
For publication, `upload` allows draft submission and `remix` allows remix
submission. Immediate publication also requires `self_publish`, and immediate
withdrawal requires `self_unpublish`. Use the selected source’s
`availableActions` to check its current state. Check
`capabilities.editAdsPreference` before changing the Show ads preference.

Run `node tools/troy.mjs profile get --json` to check the connected owner's public
display name, profile URL, description, link and avatar before working on a game.
This command requires both upload and self-publish access. It checks that the
profile URL belongs to the connected account. An unresolved URL returns a conflict.

`account get` reports the server's implemented OpenAPI operation IDs in
`implementedOperations` on servers with profile support. Use this together
with account capabilities and the source's current blockers. Older servers
omit the operation list. A source action such as publish can be available on
the website before a corresponding terminal operation ships.

To edit your profile, copy the returned `revision` to `expectedRevision` in a
JSON file. Include a unique `editId` and the fields you want to change.
`displayName` accepts 32 characters, `profileTitle` 20, and `profileLinkLabel`
32. Supply an HTTP or HTTPS `profileLinkUrl` or an empty string to clear it.
The canonical profile URL stays bound to your account when your name changes.

```sh
node tools/troy.mjs profile update --file profile-edit.json --json
node tools/troy.mjs preferences get --json
node tools/troy.mjs tags list --limit 50 --json
node tools/troy.mjs preferences update --file preferences-edit.json --json
```

Use each tag's `slug` in the preference edit's `tagIds`. When
`nextCursor` has a value, pass it to `tags list --cursor` for the next page.

Preferences have their own revision and use the same edit format. Set
`tagIds` to an array of discovery tag slugs, or `[]` for all tags. Accounts
with ad-free access can also set the boolean `adsEnabled`. Retry an interrupted
edit with its original file. A stale revision calls for a fresh read and edit ID.

```sh
node tools/troy.mjs sources list --limit 25 --json
node tools/troy.mjs sources get SOURCE_ID --json
node tools/troy.mjs versions list SOURCE_ID --json
node tools/troy.mjs versions get SOURCE_ID VERSION_ID --json
node tools/troy.mjs games list --json
node tools/troy.mjs uploads list --source SOURCE_ID --json
node tools/troy.mjs uploads get SESSION_ID --json
node tools/troy.mjs publications list --json
```

Pages contain `items` and `nextCursor`; pass that cursor with `--cursor` for the
next page. Limits are 1–50. Session listing uses `cursor` for its continuation.
Cursors belong to one account and collection. Owner reads include private drafts
and hidden games; they do not add those games to public discovery. Staff roles
never expose another creator's resources through this API.

Source responses separate editable and published versions, remix consent and
technical eligibility, and live publication state. `availableActions` provides
current role/status blockers. Mutations must still recheck current state;
inspection does not reserve an action. Historical upload access follows the
source's current owner, not its historical quota-accounting owner.

### Change your profile photo

Read the profile revision with `profile get` and generate an edit ID with
`node -p "crypto.randomUUID()"`. Keep both values until the edit completes.

```sh
node tools/troy.mjs profile avatar EDIT_ID PROFILE_REVISION studio.png --json
node tools/troy.mjs profile avatar-status EDIT_ID --json
node tools/troy.mjs profile get --json
```

Repeat the first command with the same file and revision after an interruption.
The server crops the center to a 512-pixel square, removes image metadata and
publishes a JPEG. Use a JPEG, PNG, WebP, GIF or supported HEIF image up to
8 MiB and 32 megapixels. If the browser changes the profile during upload,
use `profile avatar-cancel EDIT_ID`, read the new revision and start a new
edit. The active upload expires after 24 hours. Upload and self-publish access
are required for all avatar operations.

## Edit the current version

### Upload or replace a bundle

Run these commands from the kit with a game folder, a ZIP, or a list of loose
files. Keep the release settings and transfer journal outside the game folder.
Inspect lists the accepted files, skipped paths, entry point and content digest.

```sh
node tools/troy.mjs uploads inspect ./my-game --json
node tools/troy.mjs uploads push ./my-game --file release.json --journal first-upload.json --json
```

A `release.json` for a landscape game can contain:

```json
{"title":"My Game","creator":"Original author and music credits","publicUrl":"my-game","entryFile":"index.html","playOrientation":"landscape","remixable":false}
```

The server imports `troy-game.json` from the bundle. To choose existing bundle
artwork, add its relative path as `previewFile`. Progress goes to stderr.
The final result includes `sourceId`, `versionId`, `gameId` and `sessionId`.
Use the same account and API environment when resuming. The journal contains
identifiers, settings and a content digest. File-transfer credentials stay in memory.

```sh
node tools/troy.mjs uploads resume first-upload.json ./my-game --json
node tools/troy.mjs uploads cancel first-upload.json --json
node tools/troy.mjs uploads push ./new-build.zip --source SOURCE_ID --file release.json --journal replacement.json --json
```

Interrupting the CLI pauses the transfer. Resume with the original files while
bytes are outstanding. After verification, the journal alone can finish the
draft. A replacement stages a new version under the existing game ID. Read
`versions get` to compare its imported listing with the retained edits before
publication.

### Inspect the staged game and artwork

```sh
node tools/troy.mjs previews open SOURCE_ID VERSION_ID --json
node tools/troy.mjs previews remix PROJECT_ID VERSION_ID --json
```

Open `previewUrl` to play the selected version and `artworkUrl` to inspect its
selected splash. The artwork URL is null while no image is available. Treat
these links as private. They expire within an hour, and each asset request
checks that the terminal and owner still have access. Run the command again
after changing the artwork or replacing the draft.

### Edit the player-facing listing

Read the current version with `versions get` and copy its `revision` into
`expectedRevision`. Save the fields you want to change in a local JSON file.

```json
{
  "editId": "device-settings-1",
  "expectedRevision": 0,
  "supportedDevices": ["phone", "tablet", "desktop"],
  "orientation": "adaptive",
  "controls": { "touch": "Tap a tile.", "mouse": "Click a tile." }
}
```

Run `node tools/troy.mjs versions update SOURCE_ID VERSION_ID --file metadata.json --json`.
The command sends `PATCH /sources/{sourceId}/versions/{versionId}/metadata`.
The response includes the saved listing, orientation and revision. Omitted fields
and control descriptions retain their values. A null control removes that input.
Set `supportedDevices` to null to clear the draft selection.
Phone and tablet need touch instructions for publication. Desktop needs keyboard
or mouse instructions. Orientation applies to phone and tablet play.

Retry an interrupted request with the same file and edit ID. On a stale revision,
read the version again, reconcile the changes and use a fresh edit ID. The owner
needs current upload access and an editable bundle version. Staff-managed hosted
games and remix projects use their web editors. Publish the staged version through
the existing workflow to change the public game.

## Publish a release

Use the source, version and game IDs from the settled upload. Save this as
`publication.json`, replacing the example values with the IDs and public URL
of your game.

```json
{
  "sourceType": "draft",
  "sourceId": "SOURCE_ID",
  "versionId": "VERSION_ID",
  "gameId": "GAME_ID",
  "publicUrl": "my-game",
  "type": "publish",
  "mode": "self"
}
```

Generate a request ID with `node -p "crypto.randomUUID()"` and keep it with
the release file. Run these commands with the same ID. If submission is
interrupted, resubmit the same file and ID to recover the original request.

```sh
node tools/troy.mjs publications submit REQUEST_ID --file publication.json --json
node tools/troy.mjs publications status REQUEST_ID --wait 120 --json
```

With upload access alone, use `"mode": "pending"` to request manager review.
Status includes the review note and the live listing and play links when
available. An approved request can still be queued, running or failed.
On a failed self-approved request use `publications retry REQUEST_ID ATTEMPT_ID`
and keep the attempt ID for retries of that command.

To republish, upload with `--source SOURCE_ID` and a fresh transfer journal.
Inspect the replacement with `previews open`, update `versionId` in a second
publication file, and retain the original `sourceId`, `gameId` and public URL.
Submit that file with a **new** request ID and check `liveVersionId` against the
replacement. To withdraw the published version, submit its current identifiers
with `"type": "unpublish"`. Immediate withdrawal requires self-unpublish access.

## Revoke a terminal session

```sh
node tools/troy.mjs auth sessions list --json
node tools/troy.mjs auth sessions revoke SESSION_ID
node tools/troy.mjs auth logout
```

Logout revokes this terminal session before removing its local credential. An
already expired or revoked credential is also removed. Network failure retains
the credential so revocation can be retried. Revoke lost
machines from TROY's account menu â†’ **Terminal access**. Browser sign-in and
terminal sessions are managed separately.

## Environments and output

`--emulator` explicitly selects a local server and a separate credential file.
Its default API base is
`http://127.0.0.1:5001/troy-6c65c/europe-west2/creatorApi/api/creator/v1`.
Use `--emulator --api-url URL` for another local instance. Production credentials
are accepted only for `https://playtroy.com/api/creator/v1`; redirects are refused.
Do not disable TLS verification for local HTTPS.

Normal output is readable JSON. `--json` emits one compact result or error to
stdout, with login instructions/progress on stderr. Credentials and private
device codes never enter output. The CLI uses these exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Completed |
| 1 | Request, local storage or unexpected response failure |
| 2 | Command usage error |
| 3 | Missing/invalid authentication or denied login |
| 4 | Current permission denied |
| 5 | Bounded wait elapsed |

If the API is unavailable, inspect durable operation status before repeating a
mutation. Missing upload or self-publication access must be resolved through
TROY's developer-access workflow; signing in again cannot grant a role.

## Public HTTP contract

The [OpenAPI document](creator-openapi.json) describes this implemented contract.
Requests use `Authorization: Bearer <opaque credential>` after approval.
Responses have `{ "apiVersion": "v1", "data": ... }`; failures have an `error`
with a stable `code`, safe `message` and `retryable` boolean. No Firebase Admin
credentials or direct database writes are used. Server diagnostics never promise
that static inspection proves gameplay works.

The local harness and read-only MCP remain credential-free and independent of
the Creator API. See [testing](testing.md) for game integration acceptance.

## Make a playable ad

Use the separate [PlayableAds toolkit](https://github.com/ArchageXIII/PlayableAds#attach-to-troy)
to build a short 2D ad, with a developer or coding agent. Its guide covers
**build â†’ verify â†’ attach â†’ inspect feedback**. Use the same TROY Google account
to attach the Google release ZIP in the creator workspace. CLI ad attachment is
not implemented yet; terminal authentication does not enable it. Attaching an ad
starts no campaign and does not establish advertising-platform approval.
## Validate a local game listing

### Edit game details

Read the current draft version with `versions details` to get its credit,
title, URL slug, remix consent, orientation, entry choices and revision.
`versions get` includes `importedGameInformation` when the bundle supplied a
valid listing. Compare it with `gameInformation` before changing the saved copy.

```sh
node tools/troy.mjs versions details SOURCE_ID VERSION_ID --json
node tools/troy.mjs urls check my-game --source SOURCE_ID --json
node tools/troy.mjs versions edit SOURCE_ID VERSION_ID --file details.json --json
```

For example, a credit edit file contains
`{"editId":"credit-edit-1","expectedRevision":"REPLACE_WITH_RETURNED_REVISION","creator":"Original game and music credits"}`.
Include only the fields to change. A URL check is advisory. Publication reserves
the final URL. Resend the same file after a lost response. If another editor has
changed the draft, read its details again before choosing a new edit ID.

### Check listing information offline

Run `node tools/troy.mjs information validate GAME_FOLDER --json` against the
final upload folder. It checks the root manifest offline without signing in.
See the [listing fields and publication workflow](assets.md#player-facing-game-information).
On servers supporting listing information, `versions get SOURCE_ID VERSION_ID`
returns the saved version copy in `gameInformation`. The corresponding
`games get GAME_ID` field describes the published snapshot.

## Remove unpublished content

Run `removals status draft SOURCE_ID` before removing a draft. An eligible response includes the current version and an operation ID. Supply that version to `removals remove draft SOURCE_ID EXPECTED_CURRENT_VERSION_ID`. If status explicitly reports a null current version, use `--without-current-version` in place of the expected version ID. A published game must first be unpublished. Removal permanently deletes the selected content. After an interruption, inspect status and repeat the same command to resume cleanup.

Use `removals status remix PROJECT_ID` and `removals remove remix PROJECT_ID EXPECTED_CURRENT_VERSION_ID` for your remix project. Add `--version REMIX_VERSION_ID` to both commands to remove a single unpublished version. Removing the final version also removes the project.

## Automatic splash generation

Run `node tools/troy.mjs captures status draft SOURCE_ID VERSION_ID` to see the capture state, attempt count, selected artwork and recovery guidance. Substitute `remix` for an owned remix. When `canRetry` is true, run `node tools/troy.mjs captures retry draft SOURCE_ID VERSION_ID RETRY_ID` with a new UUID. Repeat the same ID to recover a lost response. Poll status until ready or failed. The worker preserves a manual selection. Use the version preview command to inspect the resulting artwork.

## Select or replace artwork

Read the current version before editing. The result contains the selected image,
the bundle paths available for selection and a revision. Generate an edit ID
with `node -p "crypto.randomUUID()"` for each change. Use `remix` in place of
`draft` for the selected version of an owned remix.

```sh
node tools/troy.mjs artwork status draft SOURCE_ID VERSION_ID --json
node tools/troy.mjs artwork select draft SOURCE_ID VERSION_ID EDIT_ID REVISION cover.webp
node tools/troy.mjs artwork upload draft SOURCE_ID VERSION_ID EDIT_ID REVISION ./new-cover.png
node tools/troy.mjs artwork edit-status draft SOURCE_ID VERSION_ID EDIT_ID
node tools/troy.mjs artwork cancel draft SOURCE_ID VERSION_ID EDIT_ID
node tools/troy.mjs artwork clear draft SOURCE_ID VERSION_ID EDIT_ID REVISION
```

Each example edit uses its own ID and current revision. For interrupted uploads,
repeat the original command with the same ID, revision and file. The CLI resumes
the authorized transfer and verifies its content before applying the selection.
A completed change updates the live artwork when this exact version is published.
Clearing the explicit selection allows the player to use its normal fallback.
Images must be PNG, JPEG, WebP, GIF or SVG and smaller than 50 MiB for drafts
or 10 MiB for remixes.

## Find a game or resume a remix

With the remix role, list published source games and inspect the version before planning. Keep following `nextCursor` until it is null, including when a page contains no eligible games. The server checks the bundle again when planning or generation starts.

```sh
node tools/troy.mjs remix-sources list --limit 10 --json
node tools/troy.mjs remix-sources get GAME_ID --json
node tools/troy.mjs remixes list --json
node tools/troy.mjs remixes get PROJECT_ID --json
node tools/troy.mjs remix-versions list PROJECT_ID --json
node tools/troy.mjs remix-versions get PROJECT_ID VERSION_ID --json
node tools/troy.mjs planner-sessions list --json
node tools/troy.mjs planner-sessions get SESSION_ID --json
node tools/troy.mjs remix-jobs list --json
node tools/troy.mjs remix-jobs get JOB_ID --json
```

The version includes the saved listing and any generated proposal in `importedGameInformation`. Session details include the completed conversation and revision. Job details give the result project and version IDs. Only the authenticated owner's workspace appears.

### Plan through text or voice

Start with the game and version from `remix-sources get`. For a refinement also
supply the current saved `remixProjectId` and `sourceRemixVersionId`. For example,
save the following as `target.json` with your chosen IDs.

```json
{"sourceGameId":"GAME_ID","sourceVersionId":"PUBLISHED_VERSION","editId":"open-one"}
```

Check AI availability and source preparation with `planner readiness --file readiness.json`, using the same target fields with the edit ID omitted. Its response identifies the version whose context was checked, including the saved remix version for a refinement.

Run `node tools/troy.mjs planner open --file target.json --json`. Save the
returned session ID, run ID and revision. A text reply file looks like this.

```json
{"sourceVersionId":"PUBLISHED_VERSION","runId":"RUN_ID","expectedRevision":0,"turnId":"turn-one","text":"Make the ship amber and preserve its controls."}
```

Send it with `node tools/troy.mjs planner reply SESSION_ID --file turn.json --json`.
Retry an interrupted turn with the same ID and text. Read the updated conversation
with `planner-sessions get SESSION_ID`. To finalize, send the source version, run ID
and latest revision with `planner finalize SESSION_ID --file step.json`. The reply
includes the final prompt. Resume, reset and complete use the same three fields
plus a fresh `editId` for each intended transition. Reset starts a new run.

A WebRTC client can use `planner voice-bootstrap` with the same source, run and
revision, then `planner voice-connect` with an SDP offer in `sdp`. Apply the
returned answer to the peer connection. Save completed voice transcript entries
with `planner save`, setting `plannerMode` to `voice`. Keep connection material
and conversation text private. Fixture mode supports text planning and returns
a voice-unavailable response when a real peer connection is requested.

### Generate and manage a remix

Choose a unique operation ID for each intended build and keep it until you receive
the job ID. For a finalized plan, put the session ID, run ID and revision into
`build.json` together with the source game and its published version.

```json
{"sourceGameId":"GAME_ID","sourceVersionId":"PUBLISHED_VERSION","plannerSessionId":"SESSION_ID","runId":"RUN_ID","expectedRevision":3}
```

Run `node tools/troy.mjs remix-jobs start OPERATION_ID --file build.json --json`.
For a direct build, supply a `prompt` in place of the three planner fields. To
refine a saved version, also supply `remixProjectId` and `sourceRemixVersionId`.
Repeat an interrupted start with the same operation ID and file to recover its job.
Poll `remix-jobs get JOB_ID` until completed, failed or canceled. A completed
job identifies the generated project and version. Cancel an active job with
`remix-jobs cancel JOB_ID`. Retry a failed job with `remix-jobs retry JOB_ID NEW_OPERATION_ID`
and poll the returned job. Use `remix-jobs clear JOB_ID` to dismiss it from your job list.

### Save, select and prepare a version

Read the project with `remixes get PROJECT_ID` and compare its generated and saved
listing with `remix-versions get PROJECT_ID VERSION_ID`. Save this selection
as JSON, using the current version from the project or `null` if it has none.

```json
{"editId":"save-one","expectedCurrentVersionId":"CURRENT_VERSION"}
```

Run `remix-versions save PROJECT_ID VERSION_ID --file selection.json` to keep a
generated version. Use `activate` to switch the working version. Use `prepare`
to save it and request discovery tags. Give each intended action a fresh edit
ID. Repeat an interrupted command with the original file. When preparation
returns `pending`, repeat the same command to check progress. A `superseded`
result means another version became current before preparation finished.

### Edit the working remix

Use `remix-versions details PROJECT_ID VERSION_ID` for the working version's
title, credit, public URL, remix consent, orientation, tags and revision. Get
tag choices from `remix-tags list`. Choose at most one existing tag per type.
To save an edit, pass a JSON patch to `remix-versions edit PROJECT_ID VERSION_ID --file details.json`.

```json
{"editId":"credit-one","expectedRevision":"REVISION_FROM_DETAILS","creator":"Studio name","tagIds":["arcade"]}
```

The working version keeps its verified entry file. For a published version the
website and CLI also update the live title, credit, URL, tags and artwork. For
player instructions and device targets use `remix-versions get` to inspect the
saved `gameInformation`, generated `importedGameInformation` and integer
`revision`. Stage those fields with `remix-versions update PROJECT_ID VERSION_ID --file listing.json`.
Publication copies the staged listing to the public game.

```json
{"editId":"listing-one","expectedRevision":0,"supportedDevices":["desktop","phone"],"orientation":"landscape","controls":{"keyboard":"Use the arrow keys.","touch":"Use the on-screen steering pad."}}
```
