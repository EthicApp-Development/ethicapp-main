# Takeout import fixtures

## `takeout-v1-package.zip`

An `ethicapp-takeout/v1` package, the format EthicApp wrote before design documents v2 (#1296). EthicApp no longer writes this format, so the file is a frozen artifact: it is never regenerated, and a change to the export or to the test helpers does not change it. The round-trip suite (`../takeout-round-trip.integration-test.mjs`, #1467) imports it as an installation would import a package downloaded before v2.

- SHA-256: `427ccaa2dd193a55d8ca948bbadcf7da5753dd057a564d2ea59c9ce8d376b680`
- Size: 16589 bytes.
- Made on 2026-12-25, once, at commit 7453a30c of `epic-1460-takeout-import`, by calling `writeV1Package(root)` from `../takeout-import-fixtures.mjs` and copying the zip it wrote. That writer uses the export's zip writer (`services/takeout/zip-file-writer.js`) and the canonical v1 examples (`canonical-schemas/takeout/examples/`): the case envelope `takeout-case-envelope-v1/own-case.json` with a PDF, its representation and two rendered pages; the design envelopes `takeout-design-envelope-v1/design-with-own-case.json` and `design-with-referenced-case.json`, each with a legacy v1 design document (`leftoverDesignV1()` of `services/takeout/__tests__/takeout-design-fixtures.mjs`); and the activity document `ethicapp-activity-export-v1/semantic-differential.json`. The PDF and PNG bytes are random, so running the writer again gives a different file.

`../takeout-v1-fixture.node-test.mjs` checks that the committed bytes have this SHA-256 and that the package reader accepts them as a v1 package.
