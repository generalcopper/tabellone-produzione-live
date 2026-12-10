# DDT 1585 recovery and separately sellable packaging — 10 December 2026

DDT 1585 was blocked because two genuinely new finished-product codes had no Hub catalogue definition: 00096SANGIORGIO and 00122SANGIORGIO. Neither had an exact existing description/unit match. The owner confirmed both use the existing flacone_1kg_lt BOM, contributing 24 bottles, 24 caps and two twelve-piece packs. Two permanent product definitions were created together, with exact source-document/BOM checks, explicit consumption policies, a configuration backup and an approval audit. Existing product/category records were not overwritten.

The simulation also identified a separate planner defect: ST0090B03BI01E and 201D50SPEBISF are inventory packaging and are also separately sellable finished-product records. Presence in the sales catalogue was silently excluding them from production BOMs and alias groups. Explicit inventory categories now determine inventory-component eligibility. Finished-only codes, unknown inventory categories, incompatible units and nonproduction categories remain excluded. Existing counting policies and the agent-warehouse finished-goods flow are retained.

The worker now reports all missing product codes, units and document-row positions together. Names and counterparties are excluded from diagnostics. Exact full-description matching remains enabled; unrelated new products are not assigned a BOM by guessed descriptions.

## Runtime

Source: 328723999ba11bd235186e19690d5b353878c1ec.
Revision: hub-ddt-automation-catalogue-328723999b.
Image: europe-west8-docker.pkg.dev/tabellone-produzione-liv-e313e/cloud-run-source-deploy/hub-ddt-automation@sha256:0069062c6a777d12134bfd79d877f1c9721b083ed03c57083e89c4f45c907bda.

Only planner.mjs, consumption-policy.mjs and shared-alias.mjs changed relative to the verified live catalogue image. Environment, service settings, scheduler and Hosting were preserved. The build rechecked baseline source hashes and reran all 60 calculation tests. The previous revision hub-ddt-automation-catalog-5438f3e15b remains available as a code rollback; never replay completed inventory movements during rollback.

DDT 1585 completed through the normal scheduler at 2026-12-10T17:27:06.976Z (18:27 Rome), with one operation and eight inventory movements. A second scheduler cycle left the completion unchanged and created no duplicates. All eight ledger totals matched guarded balances. The two new catalogue records are persistent and available for future DDTs. No active pending/blocked/review document remained.

## Scoped reconciliation

A read-only comparison across 1,587 cached documents found one previous autonomous completion affected by the dual-catalogue defect: DDT 1575 of 4 December. Its eight existing movements omitted 240 bottles and 240 caps. The separate production movement on that date concerns cuport1, whereas the relevant DDT line is 1053; it is not the same finished product.

Maintenance source: 7d3f30e233f0d6fcd05cde492c43b8f798828c6c. reconcile-components.mjs is explicit maintenance code and is not installed in the scheduler runtime. It validates the exact completed source/operation, the reviewed delta, original ledger references, the current BOM, available balances and post-cutover status. A single guarded transaction backs up the old completion/operation/state, adds only the two omitted movements and appends their references. Existing eight ledger entries and every other completion remain unchanged. Deterministic receipt and movement IDs make retries idempotent.

The correction completed at 2026-12-10T17:33:27Z. A repeat invocation created no duplicates. Bottle balance: 27,616; cap balance: 59,001, both reconciled with ledger totals. All 39 historical acknowledgements and pre-cutover stock remained unchanged; historic simulated planning differences were not replayed.

## Validation and evidence

60 calculation tests, 19 worker/emulator checks and six focused reconciliation checks passed (85 reported tests). Coverage includes missing codes, separately sellable packaging, aliases, concurrent retries, competing stock requests, interrupted commits, stale/changed sources, historical exclusions and insufficient stock. NUC monitor, remote access and Danea watchdog were healthy at 18:28 Rome.

Evidence is in hub-ddt-catalogue-2026-12-10/: planning.json, dual-catalogue-audit.json, build.json, runtime-deployment.json, activation.json, final-verification.json, previous-ddt-review.json, previous-ddt-correction-plan.json and previous-ddt-correction.json. final-verification.json records the 18:27 snapshot before the explicitly documented 1575 correction; previous-ddt-correction.json records the later two-record update and final balances.
