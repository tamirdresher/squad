---
"@bradygaster/squad-cli": patch
"@bradygaster/squad-sdk": minor
---

Refuse to overwrite `.squad/config.json`, `squad-registry.json`, `upstream.json` or `plugins/marketplaces.json` when the existing file is not valid JSON (#2637). Commands such as `squad config model`, `squad economy on`, `squad externalize`, `squad init --state-backend`, `squad init --mode remote`, `squad registry add`, `squad upstream add` and `squad plugin marketplace add` now exit non-zero with an error naming the file and leave it unchanged, instead of replacing it and erasing the other settings. A missing file is still created and a leading UTF-8 BOM is ignored. `squad init --mode remote` now keeps the other settings in an existing config. Readers of these files also ignore a leading BOM. The SDK writers (`writeModelPreference`, `writeEconomyMode`, `addRegistryEntry` and the rest) now throw `JsonFileParseError` in this case; the new `readJsonFileForUpdate` helper is exported.
