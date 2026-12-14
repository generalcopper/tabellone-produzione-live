# DDT 1591 and approved uncoded packaging

General Copper, 14 December 2026. All operational times below use Europe/Rome.

An operator completed DDT 1591 at 18:20 without any inventory movements. The Danea document has one 1,000 kg production row for DRYFLOC 2802 MT in 10 kg bags. The stock team created the category `sacco_10_kg_preformato` afterwards. The owner confirmed 1 bag per 10 kg and 1 carton per 20 kg. The warehouse team corrected the Cerea bag count from 38 to 3,800 at 18:35. The recovery uses this recorded count.

## Runtime

The service `hub-ddt-automation` is on revision `hub-ddt-automation-packaging-023b8d5315`. The source is `023b8d5315b13064b4029f6f680eb6c33e40f220`. The verified prior revision was `hub-ddt-automation-catalogue-328723999b`. The build checked baseline file hashes and reran pure calculation tests before activation. Only store.mjs, synchronize.mjs and uncoded-packaging.mjs changed in the runtime image. Hosting, the Danea reader and scheduler settings are unchanged.

The optional rule in `orgs/generalcopper/hubDdtAutomation/main.uncodedPackaging` applies only to one uncoded row in Produzione with the same normalized full description, customer and kg unit. The scheduler checks the current verified XML and snapshot against the cached record, including the customer omitted by the legacy document hash. The rule is pinned to the approved BOM fingerprint. It uses exact component counts and the existing guarded stock planner. Empty, mixed, changed or ambiguous records, returns and nonintegral consumption require review. Stock shortages wait for automatic retry. No estimated rounding, product creation or changes to Danea source rows are required.

## One-time recovery

The 18:38 transaction retained the original closure, actor, date and operation ID. It saved the previous category, completion, operation and state, changed the carton coefficient from 10/20 to 1/20, enabled the verified rule and added the two omitted movements. The receipt and movement IDs are deterministic. The guarded ledger recorded 100 white 40 × 70 bags and 50 cartons 20 KG. DF from Cerea. Post-recovery stock was 3,700 bags and 7,764 cartons. The recovery script is maintenance code outside the scheduler image. A retry recognized the existing receipt and wrote nothing. The September DDT 1354 and all historic acknowledgements were left in place.

## Checks and rollback

The local Firestore emulator and calculation suite passed 97 tests, including competing retries, stale input, interrupted commits and restocking. Another 57 warehouse tests passed along with the ordered-warehouse checks. The release evidence includes the build, staged revision, dry run, activation and subsequent verification in the matching directory. The read-only future simulation checks a 300 kg quantity against 30 bags and 15 cartons.

To suspend this specific new rule, set only its enabled flag to false. Preserve the completion, movements, configuration backup and receipt when rolling back code. Any later stock change requires separate reconciliation against the live ledger. Never replay a completed DDT or undo the warehouse team's count as part of a service rollback.
