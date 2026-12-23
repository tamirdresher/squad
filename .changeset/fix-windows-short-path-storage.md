---
"@bradygaster/squad-sdk": patch
---

Fix "Symlink traversal blocked" errors from the file storage provider on Windows when the squad root is reached through an 8.3 short path such as `C:\Users\RUNNER~1\...`. The provider now resolves both the root and each target with the native realpath, so both sides use the same long path.
