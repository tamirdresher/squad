import os from 'node:os';
import { defineConfig } from 'vitest/config';

// Windows process creation and file I/O are several times slower than on the Linux CI
// runners, and many suites spawn git, gh and node children. With the Linux defaults a local
// Windows run fails hundreds of tests on 5s/10s timeouts and on workers starving each other.
// Linux and macOS keep vitest's defaults, so CI is unchanged.
const windows = process.platform === 'win32';
const windowsTimeouts = windows ? { testTimeout: 30_000, hookTimeout: 60_000 } : {};
const windowsWorkers = windows ? { maxWorkers: Math.max(1, Math.floor(os.availableParallelism() / 2)) } : {};

export default defineConfig({
  resolve: {
    // Force vitest to resolve @bradygaster/squad-sdk from the workspace root,
    // not from a duplicate copy under packages/squad-cli/node_modules/.
    // Without this, vi.mock('@bradygaster/squad-sdk') targets the root copy
    // but the code under test imports from the duplicate — bypassing the mock.
    dedupe: ['@bradygaster/squad-sdk'],
  },
  test: {
    include: ['test/**/*.test.ts'],
    ...windowsTimeouts,
    ...windowsWorkers,
    globalSetup: ['test/setup/tracked-worktree-guard.ts'],
    // Redirect every profile-level directory Squad knows about into a temp dir before any
    // test loads, so no test can read or write the developer's real user profile.
    setupFiles: ['test/setup/profile-guard.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html'],
      reportsDirectory: './coverage',
      include: ['src/**/*.ts', 'packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.d.ts', '**/node_modules/**'],
    },
  },
});
