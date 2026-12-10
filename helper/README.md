# Captain's Draft Board local helper

Runs on the PC where you play Dota and lets the board's **Setup → Enemy scouting → Detect live lineup** import the ten players of your current match while heroes are being picked.

## How it works

1. Dota 2 started with `-condebug` writes its console to `…/dota 2 beta/game/dota/console.log`. When you join the game server at the start of picks it logs
   `LOBBY STATE RUN: lobby <lobby id>: Player AccountID <you> connecting to MatchID <match id> …`.
2. **Bot account (main source).** The helper signs in a separate Steam account of yours (the "bot") with a saved sign-in token, connects it to the Dota game coordinator, and asks for that lobby with the same request the Dota client uses to find a game to watch (`FindTopSourceTVGames` with `lobby_ids`). The answer lists the ten players with their teams (0 = Radiant, 1 = Dire) and slots. In real matches all ten players came back within seconds of joining, during picks.
   The helper asks only for the lobby in your console log, at most every 10 s until the lineup is complete, and then stops asking for that lobby.
3. **Steam Web API (optional fallback).** With a Steam Web API key the helper also tries
   `GET https://api.steampowered.com/IDOTA2MatchStats_570/GetRealtimeStats/v1/?server_steam_id=<game server>`.
   Valve answers this only for games it publishes for spectating (top-rated and featured games); ordinary matches get `HTTP 400`.
4. It serves `GET http://127.0.0.1:8765/live-roster` as
   `{status: "ready", matchId, accountId, teams: [{side: 2, ids: [5]}, {side: 3, ids: [5]}]}` (2 = Radiant, 3 = Dire),
   or `{status: "waiting" | "error", message}` until a source returns two full teams that include you.

The helper only reads files, talks to Steam as the bot account, and calls the Steam Web API. It does not read game memory, hook the game or send anything to your Dota client. Your main Steam account is never signed in by the helper.

## Install

Players: install the helper with one line, no Node.js needed. The player guide has the details, the download links and the uninstall steps: [docs/live-lineup.md](../docs/live-lineup.md).

```
curl -fsSL https://captains-board.vercel.app/install.sh | sh
irm https://captains-board.vercel.app/install.ps1 | iex
```

The first line is for macOS and Linux, the second for Windows PowerShell. You can also download the files from [Releases](https://github.com/selezenart/dota-scout/releases/latest). The rest of this section is for running the helper from the repository.

## Setup

1. Install [Node.js](https://nodejs.org) 20 or newer (LTS).
2. In Steam: Dota 2 → Properties → Launch options → add `-condebug`. Restart Dota.
3. Set up the bot account once. From the repository, build the setup page first (after `npm ci` in the repo root, run `npm run build:helper-page` once), then in the `helper` folder:
   ```
   npm ci --ignore-scripts
   npm start
   ```
   Open <http://127.0.0.1:8765>. The setup page shows a status checklist and a bot sign-in form. Type the **bot** account's name and password, then the Steam Guard code from its email or Steam app (or approve the sign-in in the app). The page also has Check now, Sign out and a "Start the helper when I log in" toggle. Without the build, the helper shows a short help page instead.
   Prefer the terminal? Run `npm run bot-login` in the `helper` folder and type the name, password (hidden) and Steam Guard code. Either way, the password is not stored; Steam's sign-in token is saved to `bot-login-token.txt` in the helper data folder (see [Files and commands](#files-and-commands); readable only by your user, outside the repository).
4. Optional: put a Steam Web API key from <https://steamcommunity.com/dev/apikey> on one line in `steam-key.txt` in the helper data folder, or set `STEAM_WEB_API_KEY`.
5. Start the helper and leave its window open:
   - Windows: double-click `helper\start.bat`.
   - macOS/Linux: `./helper/start.sh` (or `npm start` in the `helper` folder).
   It should print `Connected to the Dota game coordinator.`
   To skip the terminal from now on: turn on "Start the helper when I log in" on the setup page, or run `npm run autostart-on` (macOS LaunchAgent / Windows Startup folder). The helper then runs in the background from login, signs the bot in only while Dota is running (checked every 15 s, signed out 2 minutes after Dota closes) and logs to `helper.log` in the helper data folder. `npm run autostart-off` removes it.
6. On the board, take the drafter seat and choose Setup → Enemy scouting → Detect live lineup. Allow the browser's local network prompt if it appears.

### The bot account

- Use a separate Steam account, never your main one. It needs Dota 2 in its library (free); the helper adds the free license on first sign-in. Limited accounts (no purchases) work.
- An automated client on a Steam account is a grey area under Steam's subscriber agreement. If Valve acts on it, the bot account is what is at risk.
- To sign the bot out for good: delete `bot-login-token.txt` in the helper data folder, and on the bot account use Steam Guard → "Deauthorize all other devices" (or change its password).
- If the helper prints `Bot sign-in failed`, open <http://127.0.0.1:8765> and sign the bot in again (or run `npm run bot-login`).

## Files and commands

The helper keeps its files in one per-user data folder:

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\CaptainsHelper` |
| macOS | `~/Library/Application Support/CaptainsHelper` |
| Linux | `$XDG_CONFIG_HOME/captains-helper` (default `~/.config/captains-helper`) |

`CAPTAINS_HELPER_DATA` overrides the folder. Files in it:

- `bot-login-token.txt`: the bot's Steam sign-in token.
- `bot-account.json`: the bot's account name.
- `steam-key.txt`: the optional Steam Web API key.
- `helper.log`: the helper's log (used by autostart).
- `setup-token.txt`: a random token created on each run, used by the local setup page.

An older `bot-login-token.txt` or `steam-key.txt` next to the scripts is moved into the data folder once, when the helper starts (the old file is deleted afterwards).

Commands, run in the `helper` folder:

| Command | What it does |
| --- | --- |
| `npm start` or `node server.mjs` | Start the helper. It also runs without a bot set up; <http://127.0.0.1:8765> shows the setup page. |
| `node server.mjs --setup` | Start the helper and open its page in the browser. |
| `node server.mjs --version` | Print the helper version. |
| `node server.mjs --stop` | Stop a running helper. |
| `node server.mjs --uninstall` | Stop the helper, turn autostart off and delete the saved bot sign-in; for the packaged helper, also remove the program. The Steam key and log stay in the data folder. |
| `npm run bot-login` | Sign in the bot account from the terminal (the setup page does the same). |
| `npm run autostart-on`, `autostart-off`, `autostart-status` | Start at login (macOS, Windows, and Linux through `~/.config/autostart`; Linux is untested). |

The helper's `/setup/*` actions accept only the local setup page: an exact local `Origin`, a JSON body and the per-run token from `setup-token.txt`. `/status` is the only new path the board can read: it returns the helper version, whether an update exists, the bot's state and whether the Dota console log was found.

## Options (environment variables)

| Variable | Use |
| --- | --- |
| `STEAM_WEB_API_KEY` | Key instead of `steam-key.txt`. |
| `CAPTAINS_HELPER_DATA` | Use this folder as the helper data folder. |
| `HELPER_PORT` | Listen on this port instead of 8765. |
| `HELPER_NO_BROWSER` | `1`: never open a browser window on start (mostly for tests). |
| `HELPER_NO_UPDATE_CHECK` | `1`: skip the check for a newer helper version (mostly for tests). |
| `DOTA_CONSOLE_LOG` | Full path to `console.log` when Dota is not in a Steam library the helper can find. |
| `STEAM_PATH` | Steam install folder when it is not in the default place. |
| `DOTA_ACCOUNT_ID` | Your Dota friend ID for the Steam Web API fallback when several Steam accounts use the PC. The bot source reads your account from the console log. |
| `HELPER_ALLOWED_ORIGINS` | Comma-separated site origins allowed to read the roster. Default: `https://captains-board.vercel.app,https://captains-draft-three.vercel.app` (production, develop). Setting it replaces the whole list. To use the helper with a local dev board, start it with `HELPER_ALLOWED_ORIGINS=https://captains-board.vercel.app,https://captains-draft-three.vercel.app,http://127.0.0.1:5173`. |

## Security

- Listens on `127.0.0.1:8765` only.
- Only the allowed origins get CORS access; other origins get `403`. Requests with an unexpected `Host` header get `421` (DNS-rebinding guard).
- Requests without an `Origin` header are refused when the browser marks them as coming from another site (`Sec-Fetch-Site`), so other pages cannot make the helper call Steam with `<img>` or `no-cors` requests.
- The Steam key and the bot token are never printed. Steam errors reach the browser as a generic message. After a `403` (bad key) or `429` (rate limit) the helper waits 30 s before asking Steam again for that server.
- Browser requests never trigger more than one coordinator request per 10 s; a complete lineup is answered from memory.
- The one-line installers only install a release whose `SHA256SUMS` carries a valid `SHA256SUMS.sig`. That signature is made with the release key, which only the owner holds offline, so someone who changes a GitHub release cannot sign it. macOS and Linux check it with `openssl`, Windows with .NET. Without a valid signature nothing is installed.

## Limits

- The lineup is available once you are connected to the game server (start of picks), not while the match is being accepted.
- The console-log line and the coordinator message fields were checked against the macOS Dota client in November 2026; a Dota update can change them.
- Players whose profile hides their account appear without an id; the board then asks you to enter the lineup manually.

## Releasing the helper

**Release key (once).** On your own computer, never in the repository or CI:

```sh
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out ~/.captains-helper-release-key.pem
chmod 600 ~/.captains-helper-release-key.pem
openssl pkey -in ~/.captains-helper-release-key.pem -pubout -out captains-helper-release-public.pem
node helper/build/set-installer-key.mjs captains-helper-release-public.pem
```

Back up the private key somewhere safe. Losing it means a new key and new installers. The public key goes into `web/public/install.sh` and `install.ps1`, and a test checks that both hold the same RSA-3072+ key.

1. Raise the version in `helper/package.json` and `helper/version.mjs` together (a test checks they match) and merge to `main`.
2. Tag the merge commit `helper-vX.Y.Z` (or `helper-vX.Y.Z-rc.N` to try a pre-release) and push the tag.
3. The "Helper release" workflow tests, builds and smoke-runs all four files, tries the install scripts on macOS (Apple Silicon), Linux and Windows against them, and creates a **draft** release with `SHA256SUMS`. The release holds `captains-helper-windows-x64.exe`, `captains-helper-macos-arm64.zip`, `captains-helper-macos-x64.zip`, `captains-helper-linux-x64.tar.gz` and `SHA256SUMS`; the macOS and Linux files are archived because GitHub downloads lose the executable flag. Open the draft, check it, publish it. Never publish anything else as a GitHub Release: the helper's update check reads the latest release.
   - The installer test covers macOS arm64 only (the Intel build is covered by the build smoke) and runs the scripts as they are at the tag, not the copies deployed on the site.
   - If the last step failed, delete the draft release before re-running the workflow.
   - `-rc` pre-releases are for manual testers only; the helper's update check never offers them.
   - The Windows, Linux and Apple Silicon builds use the Node that actions/setup-node installs. The Intel Mac build uses nodejs.org's darwin-x64 build, checked against SHASUMS256.txt.
   - Protect `helper-v*` tags with a repository ruleset so only the owner can create them.
4. **Sign the draft before publishing it.** On your own computer: `helper/build/sign-release.sh helper-vX.Y.Z ~/.captains-helper-release-key.pem`. It downloads `SHA256SUMS` from the draft, signs it, checks the signature against the key in the installers, and uploads `SHA256SUMS.sig`. Then publish the draft. An unsigned release cannot be installed with the one-line installers.
5. Local build (optional): `npm run build:helper-page && npm run build:helper-exe` with an official Node 24 from nodejs.org (Homebrew's node is refused), then `node helper/build/smoke.mjs helper/build/out/<file>`.
