# Shared-alias DDT allocation — 10 December 2026

DDT 1582 was blocked on code 41790401 with 86 boxes despite 20,307 equivalent boxes under code 43865101. Both catalogue records share the dashboard alias SCATOLA 20KG (20KG). The worker previously checked only the BOM's original code.

The deployed planner now resolves the dashboard's explicit shared aliases, with matching effective units and production categories. It consumes the original BOM code first, then compatible members with available stock. Every movement retains its actual code, warehouse, owner, BOM code and alias. Names without a configured alias do not establish equivalence; incompatible units stay separate. Negative historical balances, stock transaction guards and deterministic completion IDs remain enforced.

Source commit: ca302ce20a09afccb0b4a25c9191e93604ed9650. Cloud Run revision: hub-ddt-automation-alias-ca302ce20a. Only planner.mjs, consumption-policy.mjs and shared-alias.mjs changed in the runtime image. The exact deployed base image, environment and service configuration were preserved. No Hosting files, product definitions or BOM definitions were changed.

Validation: 39 calculation tests and 10 emulator tests passed, including repeated concurrent deliveries and competing documents sharing alias stock. The build rechecked baseline file hashes and reran the calculation tests. The seven previous autonomous DDTs (1575–1581), with 29 movements, matched their configured consumption and contained no duplicate movements or completion operations. All existing completion, movement and operation records remained unchanged after release; the 39 acknowledged historical cases were preserved.

DDT 1582 completed through the normal scheduler at 2026-12-10T09:55:04.923Z (10:55 Rome): 364 kg of 2EA010/0, 910 pieces of S63570014, 86 boxes of 41790401 from Concamarise, and 824 boxes of 43865101 from Cerea. One completion operation and four movements were observed. A subsequent normal scheduler cycle created no duplicate; no pending, blocked or review DDT remained. Final balances were reconciled with the actual ledgers.

Evidence: hub-ddt-alias-audit-2026-12-10.json and hub-ddt-alias-2026-12-10/final-verification.json. The runtime-deployment.json records image digests, source hashes and health/authentication checks. The previous revision hub-ddt-automation-ack-469b06d6af remains the runtime rollback point; rolling back code must never replay or remove completed stock movements.
