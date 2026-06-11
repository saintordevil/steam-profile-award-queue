# Steam Profile Award Queue

Tampermonkey userscript for queueing and sending multiple Steam profile community awards from one clean panel.

Steam normally lets you choose one profile award at a time. This script adds a profile-side queue, remembers selected awards, shows point cost before sending, and sends the selected awards in order without manually reopening the native award modal for every award.

## Features

| Feature | Details |
|---|---|
| Multi-award queue | Select any number of available profile awards from one panel |
| Real reward icons | Uses Steam's own community award icon assets |
| Red accent UI | Clean dark panel with red selected states, toggles, progress, and primary actions |
| Point-cost summary | Shows queued count, total point cost, and available point balance when Steam exposes it |
| Skip received | Keeps already received award types out of the send queue when enabled |
| Stop on error | Stops the queue after a failed request when enabled |
| Dry run mode | Test the queue flow without sending awards |
| Self-test | Runs local checks and copies diagnostics for troubleshooting |
| Persistent selection | Remembers profile-specific award selections across refreshes |
| Token-safe logs | Redacts token-like values from diagnostics and console output |

## Requirements

- A desktop browser with Tampermonkey
- A signed-in Steam account
- Enough Steam Points for the selected awards
- Access to the Steam profile that will receive the awards

## Permissions

| Permission | Why it is used |
|---|---|
| `GM_xmlhttpRequest` | Calls Steam loyalty reward API endpoints from the userscript sandbox |
| `GM_getValue` / `GM_setValue` | Stores local settings, selected awards, and recent-send markers |
| `GM_setClipboard` | Copies diagnostics when requested |
| `GM_addStyle` | Injects the panel styling |
| `unsafeWindow` | Reads Steam's page-provided profile and session context |
| `@connect api.steampowered.com` | Allows award API calls to Steam |

## Install

Install directly from the raw userscript URL:

```text
https://raw.githubusercontent.com/saintordevil/steam-profile-award-queue/main/steam-profile-multi-award-queue.user.js
```

Or clone the repository and install the userscript file manually:

```bash
git clone https://github.com/saintordevil/steam-profile-award-queue.git
cd steam-profile-award-queue
```

Then open `steam-profile-multi-award-queue.user.js` in Tampermonkey.

## Usage

1. Open a Steam profile page.
2. Click `Multi award` in the profile actions area.
3. Select the awards to queue.
4. Review the queued count and point cost.
5. Click `Send selected`.

`Dry run` is off by default. Turn it on when you want to test the queue without sending any real awards.

## Screenshots

The screenshots below are redacted. Profile names, Steam IDs, and exact point balance details were removed before publishing.

| Queue overview | Selected award queue |
|---|---|
| ![Steam Profile Award Queue panel with red controls and available rewards](assets/queue-overview.png) | ![Steam Profile Award Queue panel with multiple selected rewards](assets/queue-selected.png) |

## Safety Notes

- The script does not ask for, save, print, or export Steam credentials.
- The script uses the Steam loyalty API token that Steam already exposes to the signed-in page session.
- Local Tampermonkey storage includes profile-specific selection state and recent-send markers so the queue can survive page refreshes.
- Diagnostics redact token-like values before writing them to logs or clipboard output.
- Sending awards still spends Steam Points. Review the queued count and point cost before sending.
- Steam receives one normal award request per selected award. The script automates the sequence, it does not bypass Steam's award rules or point costs.

## Disclaimer

This is an unofficial userscript and is not affiliated with Valve or Steam.

## Troubleshooting

| Issue | Fix |
|---|---|
| `Steam token is missing` | Sign in to Steam, refresh the profile page, and reopen the panel |
| `Point balance is unknown` | Refresh the panel or run self-test to inspect the API state |
| Send buttons are disabled | Make sure awards are selected, Steam token is present, and the point balance is sufficient |
| Icons do not appear | Steam's icon CDN may be blocked or slow. The script falls back gracefully |
| Something fails mid-queue | Use `Copy diagnostics` and check the browser console for `[SteamAwardQueue]` logs |

## File Overview

| File | Purpose |
|---|---|
| `steam-profile-multi-award-queue.user.js` | Tampermonkey userscript |
| `assets/queue-overview.png` | Redacted screenshot of the main panel |
| `assets/queue-selected.png` | Redacted screenshot of selected awards |

## License

MIT
