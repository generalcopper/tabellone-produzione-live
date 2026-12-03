# General Copper NUC security — 3 December 2026

User request: connect the Windows NUC General Copper, include it in company security with Wazuh and device parameters, and preserve fragile Amazon/Bionee/LG automation flows.

Completed:
- NUC_GEN_COPPER, Windows 11 Pro; independent device identity nuc-general-copper.
- Wazuh agent 006, version 4.14.8, connected to the existing manager over the restricted private LAN rule. No public port or router change; monitoring only.
- Dedicated SYSTEM telemetry every two minutes and at startup, separate DPAPI-protected signing key; current native metrics and Wazuh projection verified 10/10.
- API/alert-monitor release bc4952757af586cdb92e51f8a9115c34fc06a849; approved contract 1dcd0b6e2eae545e76077e7e9e9c749d689abc20b807650d76b697e7c5a4f8e7.
- Dashboard commit 6d9cf0bb016705d42153d54d8f49993b2de6366e; original filenames, geometry, polling and protection checks retained.
- 850 backend tests, all ordered-warehouse checks, 57 Picking regressions, and 12 offline layout comparisons passed.

## Actual scoped Hosting release

Final live version: sites/tabellone-produzione-liv-e313e/versions/c30ab5543c695865
Release: 2026-12-03T17:13:15.260Z.
Preserved source: sites/tabellone-produzione-liv-e313e/versions/b9872a99bbdf3301.

The standard GitHub deployment initially also changed five Picking files. It was corrected using the verified pre-existing live version and only the four security assets from the reviewed candidate. Serving configuration is identical. All 255 unrelated files have exactly the prior live hashes.

Only changed paths:
- /minimal-originale/capannone_3d.html
- /minimal-originale/warehouse-assets/warehouse-DAXf6-td.js
- /minimal-originale/warehouse-release.json
- /minimal-originale/warehouse-sw.js

The repository copy of /picking-notifications.css, /picking-notifications.js, /picking-whatsapp.js, /picking.html and /picking.js differs from the pre-existing live release. Those production files were restored byte-for-byte, without overwriting pending repository work. Any later full Hosting deployment must first review and preserve the actual live versions. Do not assume the previous GitHub run was the latest production release.

## Danea

No Danea account or archive is configured on the new NUC. The user will obtain the dedicated server access from the system administrator. No Danea export task, source migration, database write or existing Amazon/Bionee/LG automation change was activated.
