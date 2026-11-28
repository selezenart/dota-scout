# Live lineup: player guide

With the helper running on the computer where you play Dota, Captain's Draft Board fills in both teams of your match **while heroes are being picked** and starts scouting the enemy players.

You set it up once (about 10 minutes). After that it is two steps per gaming session: start the helper, click **Detect live lineup**.

## What you need

- The computer you play Dota on (macOS or Windows).
- [Node.js](https://nodejs.org) 20 or newer, the "LTS" download.
- This repository on that computer (`git clone https://github.com/selezenart/dota-scout.git`, or GitHub → Code → Download ZIP).
- A **second Steam account** to act as the helper's bot. A free account is enough; it does not need games, purchases or play time. Never use your main account.

> The bot account signs in automatically and asks Dota's servers for your lobby. Running an automated client on a Steam account is a grey area under Steam's rules. If Valve ever acts on it, only the bot account is affected; the helper never signs in your main account.

## One-time setup

### 1. Let Dota write its console log

Steam → Library → right-click **Dota 2** → Properties → General → **Launch options**, add:

```
-condebug
```

Restart Dota if it is running.

### 2. Install the helper

Open a terminal in the repository's `helper` folder:

- **macOS:** Terminal app, then `cd` to the folder, e.g. `cd ~/Documents/dota-scout/helper`
- **Windows:** open the `helper` folder in File Explorer, type `cmd` in the address bar, press Enter.

Run:

```
npm ci --ignore-scripts
```

### 3. Sign in the bot account

Start the helper (`npm start` in the `helper` folder) and open <http://127.0.0.1:8765>. Enter the **bot** account's name and password, then the Steam Guard code from that account's email or Steam app, or approve the sign-in in the Steam app. If the page only shows a short help text, run `npm ci` and then `npm run build:helper-page` once in the repository folder, then restart the helper.

To do it in the terminal instead, run this in the same terminal:

```
npm run bot-login
```

Type the **bot** account's name, then its password (nothing appears while you type), then the Steam Guard code from that account's email or Steam app. When you see `Bot signed in. Saved its sign-in token in …` you are done. The password is not stored; only a sign-in token is kept in `bot-login-token.txt` in the helper's data folder (Windows `%APPDATA%\CaptainsHelper`, macOS `~/Library/Application Support/CaptainsHelper`). Do not share that file.

### 4. Optional: start the helper automatically

So you never open a terminal again, turn on "Start the helper when I log in" on the setup page, or run this once in the `helper` folder:

```
npm run autostart-on
```

The helper then starts in the background whenever you log in to your computer (no window). It signs the bot in only while Dota is running and signs it out about two minutes after you close Dota. Its messages go to `helper.log` in the helper's data folder (the same folder as the token, see step 3).

`npm run autostart-status` shows whether it is on; `npm run autostart-off` turns it off. After moving the repository folder or updating Node.js, run `npm run autostart-on` again.

**macOS:** keep the repository outside Documents, Desktop, Downloads and iCloud Drive (for example `~/dota-scout`). macOS can silently stop background programs from reading those folders; `autostart-on` warns you and checks that the helper really started.

## Every time you play

1. **Start the helper** (skip this if you turned on autostart):
   - **macOS:** in Terminal, from the repository folder: `./helper/start.sh`
   - **Windows:** double-click `helper\start.bat`

   Keep the window open. Once Dota is running you will see:
   ```
   Connected to the Dota game coordinator. The lineup appears when picks start.
   ```
2. **Open the board** at <https://captains-board.vercel.app> in the same computer's browser, open your draft and take the **drafter seat**.
3. Go to **Setup → Enemy scouting → Detect live lineup**. If the browser asks to allow access to devices on your local network, allow it.
4. **Queue in Dota.** When the match is accepted and picks start, the board imports both teams (usually within 10 seconds) and starts scouting the enemy players. The button changes back once the lineup is imported.

To stop: click **Stop live detection** on the board. Without autostart, close the helper window (or press Ctrl+C) when you are done playing.

## Is the helper running? Start or stop it

**Check.** Open <http://127.0.0.1:8765> in a browser on the Dota computer. If the page says **Captain's Draft Board helper is running**, it is running. If the page does not load, the helper is not running. With autostart, `npm run autostart-status` in the `helper` folder also tells you:

- `Autostart is on and running.` — running in the background.
- `Autostart is on but not running right now (last exit code …)` — it stopped; read the log file (see step 4 above).
- `Autostart is off.` — only a helper you started yourself can be running.

**Turn it on** if it is not running:

- **Without autostart:** start it as in [Every time you play](#every-time-you-play), step 1, and keep the window open.
- **With autostart:** in the `helper` folder run `npm run autostart-on`. This starts it now and at every login.

**Turn it off:**

- **Started in a window:** close the window, or press Ctrl+C in it.
- **Autostart:** in the `helper` folder run `npm run autostart-off`. This stops it and keeps it from starting at login. On Windows, a helper that is already running stops at your next sign-out; to stop it right away, end **Node.js JavaScript Runtime** in Task Manager.

Check again at <http://127.0.0.1:8765>: the page should no longer load.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Board: "Check that the updated local helper is running…" | Start the helper (step 1) and keep its window open. Allow the browser's local network prompt. Use the board on the same computer as the helper. |
| Board keeps waiting during picks | Check Dota has `-condebug` in its launch options and was restarted. The helper only sees matches you join after Dota started with it. |
| Board: "Waiting for the drafter seat before importing the lineup." | Take the drafter seat on the board. |
| Board: "Live lineup differs from the assigned players" | The draft already has other players. Open a new draft and detect again. |
| Helper: `Bot sign-in failed (…)` | Open <http://127.0.0.1:8765> and sign the bot in again (or run `npm run bot-login` in the `helper` folder). |
| Helper: `Bot not set up yet` | The bot is not signed in. Do setup step 3. |
| Helper: `A helper is already running at http://127.0.0.1:8765` | Another helper is already running (a window, or autostart in the background). Use that one or close the window. |
| Autostart: nothing happens | Run `npm run autostart-status` and read the log file above. On macOS, if the log shows "Operation not permitted", allow Node in System Settings → Privacy & Security → Files and Folders, or keep the repository outside Documents/Desktop/Downloads. |
| Helper: `Dota console log not found` | Add `-condebug` (step 1). If Dota is installed in an unusual place, set `DOTA_CONSOLE_LOG` to the full path of `console.log` (see [helper/README.md](../helper/README.md)). |
| Some players have no account | Their Dota profile hides it. Enter those players manually on the board. |

## Turning it off for good

1. Run `npm run autostart-off` in the `helper` folder (if you turned autostart on), then delete `bot-login-token.txt` in the helper's data folder.
2. On the bot account, in the Steam app: Steam Guard → **Deauthorize all other devices** (or change the bot's password). This cancels the saved token everywhere.
3. Remove `-condebug` from Dota's launch options if you like.

## More detail

How it works, options and security: [helper/README.md](../helper/README.md).
