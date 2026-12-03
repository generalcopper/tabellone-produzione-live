# Preserve live application files

The user requires maximum care for fragile Amazon, Bionee and LG reads, sync, communications and automations. Keep General Copper acquisition isolated.

Before any Hosting release, compare the candidate against the actual latest Firebase Hosting release, including file hashes and serving configuration. The latest Git commit or GitHub deployment is not proof of the current production files: scoped manual releases may be newer.

Publish only the files authorized by the current task. Preserve every unrelated file from the actual live version byte-for-byte, and recheck the current release immediately before publishing. Do not deploy the complete repository when unrelated differences exist. Use a scoped version based on the verified live version, or resolve those differences within the user's authorized scope first.

The 3 December 2026 General Copper security release is recorded in docs/releases/general-copper-security-2026-12-03.md. At completion, five Picking files in the repository differed from live. Do not overwrite or reset either version without reviewing that record and the current live release.

Keep existing filenames and the approved dashboard layout. Retain all ordered-warehouse, authentication, signature, expiry, PWA and regression gates. Documentation-only commits must not trigger an unintended Hosting publication.
