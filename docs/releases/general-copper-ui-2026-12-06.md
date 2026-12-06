# General Copper NUC interface — 6 December 2026

The user approved publishing the supplied interface ZIP with corrected Danea notices. The monitor now describes an old copy as needing an update, rather than claiming that Danea has stopped. A newer copy is described as available, rather than claiming a restart. Notices superseded while queued or during the typing animation are discarded. The existing 60-minute freshness threshold remains enabled.

The approved avatar, animation and two-line KPI updates are included. Only `kiosk.js`, `kiosk.css`, `avatar.js` and `assets/avatar-general-copper.png` changed on Hosting. The other 20 live files, including Firebase initialization resources, and the complete serving configuration were preserved by hash.

- Site: https://general-copper-centro-operativo.web.app/?display=1
- Released: 2026-12-06 21:12 Europe/Rome
- Source commit: `e1698d44d2f3988c53684478494472d5ef7342e4`
- Hosting version: `1bf3074a35aa8a48`
- Previous Hosting version for rollback: `5d3e60ccd33dae8e`
- Release: `sites/general-copper-centro-operativo/releases/1796587928795000`
- Workflow and retained baseline proof: https://github.com/generalcopper/tabellone-produzione-live/actions/runs/47695915449

Validation passed: existing ordered warehouse gates, 57 Picking regressions, 30 Hub/monitor/privacy cases, browser rendering at 1366×768, 1920×1080 and 3840×2160, and four stale-notice timing scenarios. The unchanged connection modules also passed 12 connection recovery and nine Hub listener tests. The published 22 editable assets were independently fetched and matched to the candidate hashes. Anonymous status and snapshot API requests remained denied with HTTP 401.

At 21:13, the dedicated NUC monitor was refreshed and visually verified with the new interface, fullscreen and online. The Danea session remained connected. The copy advanced automatically from 20:20 (visible at 20:29) to 20:50 (visible at 20:59). The server task was enabled every 30 minutes and its inspected last result was zero. The earlier missed intermediate update was not explained by this investigation; no claim of a permanently repaired exporter is made. Exporter code, business data and scheduler configuration were not changed. Temporary diagnostic tools were removed after the normal NUC session was restored.

This release was published from an isolated branch; main and the unrelated primary Hosting site were not deployed. The supplied ZIP retains its filename and includes release/baseline proof and SHA256 checksums.
