---
"@bradygaster/squad-sdk": patch
---

Stop passing `--project` to `az boards work-item show`/`update` and `az repos pr update` in the Azure DevOps adapters; those commands reject it.
