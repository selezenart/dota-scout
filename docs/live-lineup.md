# Live lineup: player guide

## TL;DR

1. **Add the Dota launch option.** Steam → right-click **Dota 2** → Properties → General → Launch options: `-condebug`. Restart Dota.
2. **Download the helper and open it:** [Windows](https://github.com/selezenart/dota-scout/releases/latest/download/captains-helper-windows-x64.exe) · [macOS, Apple Silicon](https://github.com/selezenart/dota-scout/releases/latest/download/captains-helper-macos-arm64.zip) · [macOS, Intel](https://github.com/selezenart/dota-scout/releases/latest/download/captains-helper-macos-x64.zip) · [Linux](https://github.com/selezenart/dota-scout/releases/latest/download/captains-helper-linux-x64.tar.gz). If your system blocks it, see [how to allow it](#path-2-download-from-releases).
3. **Go to <http://localhost:8765>** on the same computer. It usually opens by itself.
4. **Sign in the bot** there with a **second Steam account**, never your main one.

Then click **Setup → Scouting → Detect live lineup** on the board each time you play. The full steps are below.

With the helper running on the computer where you play Dota, Captain's Draft Board fills in both teams of your match **while heroes are being picked** and starts scouting the enemy players.

Only the drafter's computer needs the helper. Your teammates do not install anything.

You set it up once (about 5 minutes). After that it is one step per gaming session: click **Detect live lineup**.

## What you need

- The computer you play Dota on (Windows or macOS). Linux builds exist but are untested with Dota.
- A **second Steam account** to act as the helper's bot. A free account is enough; it does not need games, purchases or play time. Never use your main account.

> The bot account signs in automatically and asks Dota's servers for your lobby. Running an automated client on a Steam account is a grey area under Steam's rules. If Valve ever acts on it, only the bot account is affected; the helper never signs in your main account.

## One-time setup

### 1. Let Dota write its console log

Steam → Library → right-click **Dota 2** → Properties → General → **Launch options**, add:

```
-condebug
```

Restart Dota if it is running.

### 2. Get the helper

Pick one of three ways. Most players should use the first.

#### Path 1: install with one line (recommended)

Open a terminal and paste the line for your system.

- **macOS or Linux** (Terminal app):

  ```
  curl -fsSL https://captains-board.vercel.app/install.sh | sh
  ```

- **Windows** (PowerShell):

  ```
  irm https://captains-board.vercel.app/install.ps1 | iex
  ```

What it does:

1. Downloads the newest helper from the GitHub Releases page.
2. Checks the download against the published `SHA256SUMS`. If the check fails, it installs nothing and stops.
3. Installs the helper and starts it. The setup page opens in your browser.

Where the helper lives:

- **macOS and Linux:** `~/.captains-helper/captains-helper`
- **Windows:** `%LOCALAPPDATA%\CaptainsHelper\captains-helper.exe` (in PowerShell: `$env:LOCALAPPDATA\CaptainsHelper\captains-helper.exe`)
- **Data folder** (sign-in token, log): Windows `%APPDATA%\CaptainsHelper`, macOS `~/Library/Application Support/CaptainsHelper`, Linux `~/.config/captains-helper`

To update, run the same line again. It stops the old helper, replaces it and starts the new one.

To remove the helper, run it with `--uninstall`:

- **macOS and Linux:** `~/.captains-helper/captains-helper --uninstall`
- **Windows (PowerShell):** `& "$env:LOCALAPPDATA\CaptainsHelper\captains-helper.exe" --uninstall`

#### Path 2: download from Releases

1. Open the [Releases page](https://github.com/selezenart/dota-scout/releases/latest) and download the file for your system:
   - Windows: `captains-helper-windows-x64.exe`
   - macOS, Apple Silicon (M1 or newer): `captains-helper-macos-arm64.zip`
   - macOS, Intel: `captains-helper-macos-x64.zip`
   - Linux: `captains-helper-linux-x64.tar.gz`
2. Optional: check the file against `SHA256SUMS` from the same page. The hash for your file must match the line with its name.
3. Start it:
   - **Windows:** double-click the `.exe`. SmartScreen may say the publisher is unknown. Choose **More info**, then **Run anyway**.
   - **macOS:** unzip it, then open the file. macOS blocks it the first time because it is not notarized. Go to System Settings → Privacy & Security and choose **Open Anyway**.
   - **Linux:** extract it (`tar -xzf captains-helper-linux-x64.tar.gz`) and run `./captains-helper-linux-x64`. It is untested with Dota.

The setup page opens in your browser.

#### Path 3: from the repository (for developers)

You need [Node.js](https://nodejs.org) 22 or newer and a copy of this repository (`git clone https://github.com/selezenart/dota-scout.git`). In the repository folder:

```
npm ci
npm run build:helper-page
cd helper
npm ci --ignore-scripts
npm start
```

The setup page opens in your browser. Your repository folder must stay where it is while the helper runs. More options are in [helper/README.md](../helper/README.md).

### 3. Sign in the bot account

On the setup page (<http://127.0.0.1:8765>):

1. Enter the **bot** account's name and password.
2. Enter the Steam Guard code from that account's email or Steam app, or approve the sign-in in the Steam app.
3. Press **Check now** to see that the checklist is satisfied.

The password is not stored. Only a sign-in token is kept, in `bot-login-token.txt` in the helper's data folder (Windows `%APPDATA%\CaptainsHelper`, macOS `~/Library/Application Support/CaptainsHelper`, Linux `~/.config/captains-helper`). Do not share that file.

Other buttons on the page:

- **Start the helper when I log in:** turn this on so you never start the helper by hand. It then runs in the background from login. It signs the bot in only while Dota is running and signs it out about two minutes after you close Dota.
- **Sign out bot:** signs the bot out and forgets the saved token.

If you run the helper from the repository, you can also use `npm run bot-login` in the `helper` folder to sign in from the terminal.

## Every time you play

1. **Start the helper** (skip this if you turned on **Start the helper when I log in**):
   - **Installed with the one line (path 1):** run the same install line again, or start `~/.captains-helper/captains-helper --setup` (Windows PowerShell: `& "$env:LOCALAPPDATA\CaptainsHelper\captains-helper.exe" --setup`).
   - **Downloaded (path 2):** open the file again.
   - **From the repository (path 3):** `./helper/start.sh` on macOS, or double-click `helper\start.bat` on Windows.

   Keep the window open if there is one. Check that it is running as described below.
2. **Open the board** at <https://captains-board.vercel.app> in the same computer's browser, open your draft and take the **drafter seat**.
3. Go to **Setup → Enemy scouting → Detect live lineup**. If the browser asks to allow access to devices on your local network, allow it.
4. **Queue in Dota.** When the match is accepted and picks start, the board imports both teams (usually within 10 seconds) and starts scouting the enemy players. The button changes back once the lineup is imported.

To stop: click **Stop live detection** on the board. If the helper has a window, close it (or press Ctrl+C) when you are done playing.

## Is the helper running? Start or stop it

**Check.** Open <http://127.0.0.1:8765> in a browser on the Dota computer. If the page says **Captain's Draft Board helper is running**, it is running. If the page does not load, the helper is not running.

**Turn it on** if it is not running: start it as in [Every time you play](#every-time-you-play), step 1.

**Turn it off:**

- **Installed with the one line:** run `~/.captains-helper/captains-helper --stop` (Windows PowerShell: `& "$env:LOCALAPPDATA\CaptainsHelper\captains-helper.exe" --stop`).
- **Started in a window:** close the window, or press Ctrl+C in it.
- **From the repository:** `npm run autostart-off` in the `helper` folder also keeps it from starting at login.

If **Start the helper when I log in** is on, it starts again at your next login. Turn that switch off on the setup page to stop that.

Check again at <http://127.0.0.1:8765>: the page should no longer load.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Board: "Helper not running." | Open **Get the helper** on the board or this guide, then start the helper. Use **Open helper setup** (<http://localhost:8765/>) to check it. Allow the browser's local network prompt. Use the board on the same computer as the helper. |
| Board: "Helper update available (version …)." | Run the install line again (path 1), or download the new file (path 2). |
| Board keeps waiting during picks | Check Dota has `-condebug` in its launch options and was restarted. The helper only sees matches you join after Dota started with it. |
| Board: "Waiting for the drafter seat before importing the lineup." | Take the drafter seat on the board. |
| Board: "Live lineup differs from the assigned players" | The draft already has other players. Open a new draft and detect again. |
| Install line: `Install stopped: Checksum does not match …` | The download was damaged or changed. Nothing was installed. Run the line again. If it keeps failing, use path 2 and tell the owner. |
| Install line: `Install stopped: could not download …` | Check your internet connection and run the line again. |
| Install line: `something is still using port 8765` | An old helper is still running. Close it and run the line again. |
| Install line: `only 64-bit Intel/AMD Linux is supported` (or `only 64-bit Windows`) | Your system is not supported. Use another computer for the helper. |
| Setup page: `Sign-in failed: …` (terminal `npm run bot-login`: `Steam sign-in failed: …`) | The text after the colon is Steam's reason. Check the name, password and Steam Guard code and try again. If the helper log says `Bot sign-in failed`, sign the bot in again on <http://127.0.0.1:8765>. |
| Windows install line: `The helper is still running. Close it and run the installer again.` | Close the old helper window (or stop it) and run the line again. |
| Helper: `Bot not set up yet` | The bot is not signed in. Do setup step 3. |
| Helper: `A helper is already running at http://127.0.0.1:8765` | Another helper is already running (a window, or started at login). Use that one or close it. |
| Helper: `Dota console log not found` | Add `-condebug` (step 1). If Dota is installed in an unusual place, set `DOTA_CONSOLE_LOG` to the full path of `console.log` (see [helper/README.md](../helper/README.md)). |
| Start at login: nothing happens | Read `helper.log` in the helper's data folder. On macOS, if it says "Operation not permitted", allow the helper in System Settings → Privacy & Security → Files and Folders. If you run from the repository, keep the folder outside Documents, Desktop and Downloads. |
| Some players have no account | Their Dota profile hides it. Enter those players manually on the board. |

## Turning it off for good

1. Turn off **Start the helper when I log in** on the setup page, then stop the helper (see above).
2. Remove the helper: run it with `--uninstall` (path 1), or delete the downloaded file (path 2). From the repository, run `npm run autostart-off` in the `helper` folder.
3. Paths 2 and 3 only: delete `bot-login-token.txt` in the helper's data folder. (`--uninstall` already removes it.)
4. On the bot account, in the Steam app: Steam Guard → **Deauthorize all other devices** (or change the bot's password). This cancels the saved token everywhere.
5. Remove `-condebug` from Dota's launch options if you like.

## More detail

How it works, options and security: [helper/README.md](../helper/README.md).
