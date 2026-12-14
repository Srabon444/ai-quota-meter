<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
    <img src="assets/brand/logo-light.svg" alt="AI Quota Meter" width="465">
  </picture>
</p>

<p align="center"><b>Your Claude Code plan usage, live in the GNOME top panel, macOS menu bar and Windows tray.</b></p>

<p align="center">
  <a href="https://github.com/Srabon444/ai-quota-meter/actions/workflows/build.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Srabon444/ai-quota-meter/build.yml?branch=release&style=flat-square&label=CI"></a>
  <a href="https://github.com/Srabon444/ai-quota-meter/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Srabon444/ai-quota-meter?style=flat-square&label=release"></a>
  <a href="https://extensions.gnome.org/extension/11808/ai-quota-meter/"><img alt="GNOME Shell extension" src="https://img.shields.io/badge/GNOME%20Shell-extension-4A86CF?style=flat-square&logo=gnome&logoColor=white"></a>
  <img alt="also on macOS | Windows" src="https://img.shields.io/badge/also%20on-macOS%20%7C%20Windows-f59e0b?style=flat-square">
  <a href="LICENSE"><img alt="license GPL-2.0" src="https://img.shields.io/badge/license-GPL--2.0-7a4a02?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://extensions.gnome.org/extension/11808/ai-quota-meter/">GNOME Extensions</a> ·
  <a href="#install">Install</a> ·
  <a href="#use">Use</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#build-from-source">Build from source</a>
</p>

See how much of your Claude Code plan you have used, for every account you are logged into, without opening a terminal.

![AI Quota Meter in the GNOME top panel](docs/screenshot.png)

- Shows the 5-hour and weekly limits, with bars, percentages and when each one resets.
- On macOS and Windows, also shows per-model weekly limits (for example a weekly Fable limit) when your plan has them.
- Works with several accounts at once (for example `~/.claude` for work and `~/.claude-personal` for home).
- Remembers the last values, so they show up right after you log in, even offline.
- On macOS and Windows, Codex (ChatGPT) accounts are supported experimentally.

Available as a GNOME Shell extension (Linux) and as a menu bar / system tray app (macOS, Windows).

## Install

### GNOME (Ubuntu, Fedora, …)

GNOME Shell 46 to 49. Install it from [extensions.gnome.org](https://extensions.gnome.org/extension/11808/), or download `ai-quota-meter-gnome-v….zip` from [Releases](https://github.com/Srabon444/ai-quota-meter/releases) and run:

```bash
gnome-extensions install --force ai-quota-meter-gnome-v1.2.0.zip
```

`--force` replaces an older copy, so the same command also updates it.

Log out and back in (GNOME only picks up new extensions at login), then turn it on in the Extensions app or with:

```bash
gnome-extensions enable ai-quota-meter@srabon444.github.io
```

### macOS

1. Download `ai-quota-meter-macos-v…-universal.zip` from [Releases](https://github.com/Srabon444/ai-quota-meter/releases) and unzip it.
2. Move **AI Quota Meter.app** to Applications.
3. The app is not notarized. The first time, right-click it and choose **Open**.
4. When macOS asks to let it read the "Claude Code-credentials" keychain item, choose **Always Allow**. Claude Code keeps its login there on macOS.

### Windows

Download `ai-quota-meter-windows-v…-amd64.exe` (or `-arm64.exe`) from [Releases](https://github.com/Srabon444/ai-quota-meter/releases) and run it. The icon appears in the system tray (it may sit under the `^` arrow); click it to see every account's usage.

To start it with Windows, press `Win + R`, type `shell:startup`, and put a shortcut to the exe in that folder.

## Use

You need to be logged in to Claude Code (`claude`) at least once. Every folder in your home directory that holds a login is picked up automatically, whatever its name. On macOS and Windows, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are found too; on GNOME, add such a folder in Settings.

**GNOME:** click the meter in the top panel to see each account. Open **Settings** from the menu to:

- rename accounts, and set the short label shown in the panel and its color,
- hide an account, or keep it out of the panel,
- add a folder that was not found automatically,
- choose bar, text or both, and which limit the panel shows,
- show reset times as a countdown, a clock time or both (the clock follows the system's 12- or 24-hour setting),
- set warning levels (bars turn yellow at 70% and red at 90% by default), notifications and a proxy.

**macOS / Windows:** one click opens a menu with every account and its limits, reset times and status. Light and dark mode follow the system; **Theme** in the menu switches to Light or Dark. **Open settings file** opens `config.json`:

```json
{
  "refresh_seconds": 300,
  "extra_folders": ["/Users/me/claude-work"],
  "labels": {"/Users/me/.claude": "Work"},
  "hidden": [],
  "proxy": "",
  "theme": "system"
}
```

Changes apply on the next refresh or on **Refresh now**.

If the meter shows "Login expired", open Claude Code once. It refreshes the login and the meter updates within seconds.

## Privacy

- The login files (`.credentials.json`, `auth.json`, or the macOS keychain item) are only read, never changed.
- The token is sent only to the provider's own usage API: `api.anthropic.com` for Claude, `chatgpt.com` for Codex.
- Usage numbers and account emails are cached on your computer (`~/.cache/ai-quota-meter`, readable only by you). Tokens are not cached.
- No analytics, no other servers.

## Build from source

```bash
# GNOME extension zip -> dist/
scripts/pack-gnome.sh
gjs -m gnome/test/run.js

# macOS / Windows app (Go 1.23+)
cd desktop
go test ./...
go build -o ai-quota-meter .
./ai-quota-meter -check   # fetch every account once and print it
```

Every push builds all three versions in GitHub Actions. Pushing a tag such as `v1.2.0` (matching `VERSION`) publishes them as a release.

## Notes

- The usage endpoints are the ones Claude Code and Codex use themselves. They are not public APIs and may change.
- On macOS, logins for folders other than `~/.claude` are looked up by Claude Code's keychain naming; if one is not found, set `extra_folders` and log in there once.
- Not affiliated with Anthropic or OpenAI.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
