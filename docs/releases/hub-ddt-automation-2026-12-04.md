# Hub DDT automation and common stock protection — 4 December 2026

Status: implementation and isolated validation; automatic discharge has NOT been enabled in production. The navigation fix adb2054 is already live.

Authorized scope: automatic Danea import/discharge with the Hub closed; targeted common protection for Hub, Tabellone Write, Concamarise, Prisma and Estrusore. Existing nodes, records, interfaces and unrelated Amazon/Bionee/LG services must remain intact. Danea remains read-only.

Implementation:
- Common transaction revision and exact thousandth-unit balances for the two General Copper stock ledgers. Absolute quantity corrections verify their starting balance. Historic negative bins are preserved; new withdrawals cannot make them worse.
- Existing inventory batch/transaction operations stay atomic with companion records. Non-stock paths use the native Firebase API. Hub document loads, transfers, grouped changes and production cancellation no longer partially commit or display a false local success after a cloud error.
- Server DDT ownership, deterministic operation IDs, distributed cycle lease, atomic completion/reopening, and append-only operation audit. Changed completed documents and absent historical documents are flagged for review instead of replayed.
- Source freshness advances on verified exports even when content is unchanged. Stale/invalid source times, insufficient stock and fractional component totals block new automatic discharge with an explicit reason.
- Browser AUTO becomes the server mode after ownership activation. Native browser DDT writes are denied only after server ownership is activated. Error notices remain visible in the DDT section.

Validation completed so far:
- 27 Firestore emulator integration cases, using the actual proposed rules, real worker and browser adapter: concurrent worker/client writes, idempotency, exact precision, rollback, roles, explicit reopen, missing historical references, source age, lease fencing, phase-one compatibility and unrelated transactions.
- 83 existing repository regression tests and the ordered-warehouse checks passed after the stock client integration.
- 20 application parser/planner/source/UI-contract tests passed.
- 65 isolated browser checks passed with the worker disabled, and again with synthetic server ownership enabled; no real service or business writes are used.
- Read-only comparison on 29 real document snapshots: the current pending DDT matches the legacy eight movements exactly; 26 cases match, three historical fractional BOM cases now require review instead of rounding. Inputs and production records were not modified.

Deployment must be staged. First compare the exact latest live Hosting manifest and rules; publish only authorized files on a clone of live. Seed balances from a fresh backed-up ledger snapshot, verify all stock and completed-document hashes, then atomically enable the common revision and server ownership. Old already-open application tabs require a reload before stock writes after cutover. No full repository Hosting deployment or main-branch push is permitted.

Do not announce operation to the warehouse until the autonomous service, schedule, complete/retry behavior and preservation of historical data have been verified in production. Do not repair or recreate historical movements with missing references.
