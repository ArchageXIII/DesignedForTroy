# TROY Creator API and terminal access

The **Creator API** manages your TROY account and owned game records from a
terminal. The **Game API** runs inside games and supplies lifecycle, storage and
capture integration. Never put a Creator credential in a game, browser bundle,
repository, harness configuration or MCP configuration.

This checkout includes terminal authentication, owner inspection and staged metadata edits.
Lifecycle mutation commands are still being implemented. These commands require
a TROY server with Creator API v1 enabled; a toolkit download does not activate
server support. Public deployment is a separate release step.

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

## Edit the current version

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

## Revoke a terminal session

```sh
node tools/troy.mjs auth sessions list --json
node tools/troy.mjs auth sessions revoke SESSION_ID
node tools/troy.mjs auth logout
```

Logout revokes this terminal session before removing its local credential. An
already expired or revoked credential is also removed. Network failure retains
the credential so revocation can be retried. Revoke lost
machines from TROY's account menu → **Terminal access**. Browser sign-in and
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
**build → verify → attach → inspect feedback**. Use the same TROY Google account
to attach the Google release ZIP in the creator workspace. CLI ad attachment is
not implemented yet; terminal authentication does not enable it. Attaching an ad
starts no campaign and does not establish advertising-platform approval.
## Validate a local game listing

Run `node tools/troy.mjs information validate GAME_FOLDER --json` against the
final upload folder. It checks the root manifest offline without signing in.
See the [listing fields and publication workflow](assets.md#player-facing-game-information).
On servers supporting listing information, `versions get SOURCE_ID VERSION_ID`
returns the saved version copy in `gameInformation`. The corresponding
`games get GAME_ID` field describes the published snapshot.
