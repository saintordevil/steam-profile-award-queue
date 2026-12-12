# Steam Profile Award Queue

Queue and send multiple Steam profile community awards from one panel without reopening Steam's native award modal for each award. Review total point cost up front, keep per-profile selections across refreshes, and test safely with dry run.

**[Install userscript](https://raw.githubusercontent.com/saintordevil/steam-profile-award-queue/main/steam-profile-multi-award-queue.user.js)** · **[Start here](#start-here)** · **[Previews](#previews)** · **[License](LICENSE)**

## Start here

1. Install [Tampermonkey](https://www.tampermonkey.net/) in a desktop browser and enable [userscript permission](https://www.tampermonkey.net/faq.php#Q209) if prompted.
2. Open the **[raw userscript](https://raw.githubusercontent.com/saintordevil/steam-profile-award-queue/main/steam-profile-multi-award-queue.user.js)** and click **Install** in Tampermonkey.
3. Sign in to Steam, open a Steam profile page, and click **Multi award** in the profile actions bar. Choose your awards, review the queued point total, and click **Send selected**.

**Dry run** is off by default; turn it on to test the queue without sending real awards or spending Steam Points. Future updates use the same raw URL via `@updateURL` and `@downloadURL`.

**Install with an AI agent**

> Install the Tampermonkey userscript from `https://github.com/saintordevil/steam-profile-award-queue` (raw file: `https://raw.githubusercontent.com/saintordevil/steam-profile-award-queue/main/steam-profile-multi-award-queue.user.js`). Check whether Tampermonkey is installed and userscript permission is enabled in my browser, open the raw userscript link so I can click Install, and verify the Profile Awards panel loads on a Steam profile page.

## Previews

<table align="center" width="100%">
<tr><th width="50%">Queue overview</th><th width="50%">Selected award queue</th></tr>
<tr><td width="50%" align="center" valign="top"><a href="assets/queue-overview.png"><img src="assets/queue-overview.png" width="100%" alt="Steam Profile Award Queue panel with controls, toggles, and available awards"></a></td><td width="50%" align="center" valign="top"><a href="assets/queue-selected.png"><img src="assets/queue-selected.png" width="100%" alt="Steam Profile Award Queue panel with multiple awards selected"></a></td></tr>
<tr><td width="50%" valign="top">Browse available profile awards with Steam's real icons, toggle <strong>Dry run</strong>, <strong>Skip received</strong>, or <strong>Stop on error</strong>, and inspect live logs.</td><td width="50%" valign="top">Check queued count and total Steam Points before sending, remember selections per profile, and send selected awards in order after confirmation.</td></tr>
</table>

Screenshots are redacted to hide profile names, Steam IDs, and exact point balances.

<details>
<summary><strong>Permissions and safety notes</strong></summary>

- **Account safety:** Uses the Steam loyalty web API token already exposed to your signed-in Steam page session. It never asks for, saves, prints, or exports Steam credentials, and it redacts token-like values from logs and copied diagnostics.
- **Point spending:** Sending awards spends real Steam Points and sends one normal Steam award request per selected award. Live runs always ask for confirmation first.
- **Local storage:** Stores settings, per-profile selections, and recent-send markers locally in Tampermonkey storage so selections survive page refreshes.
- **Permissions:** `GM_xmlhttpRequest` with `@connect api.steampowered.com` (Steam award API calls), `GM_getValue`/`GM_setValue` (local state), `GM_setClipboard` (copy diagnostics), `GM_addStyle` (panel styling), and `unsafeWindow` (page profile context).

</details>

<details>
<summary><strong>Troubleshooting</strong></summary>

- **Steam token is missing:** Sign in to Steam, refresh the profile page, and reopen the panel.
- **Point balance is unknown:** Click **Refresh** or **Run self-test** to check the API state.
- **Send buttons are disabled:** Confirm awards are selected, you are signed in, and your point balance covers the total cost (or enable **Dry run** to test).
- **Icons do not appear:** Steam's icon CDN may be blocked or slow; fallback badges appear automatically.
- **Queue fails mid-run:** Click **Copy diagnostics** and check the browser console for `[SteamAwardQueue]` logs.

</details>

Created by **[Saint](https://github.com/saintordevil)** under the [MIT License](LICENSE). Unofficial userscript; not affiliated with Valve or Steam.
