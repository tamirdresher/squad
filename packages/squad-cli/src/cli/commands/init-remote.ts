/**
 * squad init --mode remote — remote mode variant of the init command.
 *
 * Creates .squad/ with config.json pointing to an external team root.
 * The standard init scaffolding still runs; this just adds the config link.
 *
 * Remote squad mode concept by @spboyer (Shayne Boyer), PR bradygaster/squad#131.
 *
 * @module cli/commands/init-remote
 */

import path from 'node:path';
import { FSStorageProvider, readJsonFileForUpdate } from '@bradygaster/squad-sdk';
import { fatal } from '../core/errors.js';

const storage = new FSStorageProvider();

/**
 * Write `.squad/config.json` for remote mode.
 *
 * @param projectDir - Project root (where .squad/ lives or will be created).
 * @param teamRepoPath - Absolute or relative path to the team repo.
 * @returns The `stateBackend` already persisted in config.json, if any, so the
 *   follow-up init scaffolds for that backend instead of the default.
 */
export function writeRemoteConfig(projectDir: string, teamRepoPath: string): { stateBackend?: string } {
  const squadDir = path.join(projectDir, '.squad');
  storage.mkdirSync(squadDir, { recursive: true });

  // Always store a relative path from the project root to the team repo
  const absoluteTeam = path.resolve(projectDir, teamRepoPath);
  const relativePath = path.relative(projectDir, absoluteTeam);

  // Merge into an existing config so other settings survive; an unparseable
  // config.json throws JsonFileParseError and is left unchanged (#2637).
  const configPath = path.join(squadDir, 'config.json');
  const existing = readJsonFileForUpdate(configPath, 'object', storage) ?? {};
  // Remote mode resets projectKey, which would orphan externalized state.
  if (existing['stateLocation'] === 'external') {
    fatal('State is externalized (stateLocation is "external"). Run "squad internalize" before switching to remote mode.');
  }
  const config = {
    ...existing,
    version: 1,
    teamRoot: relativePath,
    projectKey: null,
  };

  storage.writeSync(
    configPath,
    JSON.stringify(config, null, 2) + '\n',
  );

  // Ensure .squad/config.json is in .gitignore (machine-local path, never commit)
  const gitignorePath = path.join(projectDir, '.gitignore');
  const ignoreEntry = '.squad/config.json';
  let existingIgnore = '';
  if (storage.existsSync(gitignorePath)) {
    existingIgnore = storage.readSync(gitignorePath) ?? '';
  }
  if (!existingIgnore.includes(ignoreEntry)) {
    const block = (existingIgnore && !existingIgnore.endsWith('\n') ? '\n' : '')
      + '# Squad: local config (machine-specific paths, never commit)\n'
      + ignoreEntry + '\n';
    storage.appendSync(gitignorePath, block);
  }

  const stateBackend = existing['stateBackend'];
  return typeof stateBackend === 'string' ? { stateBackend } : {};
}
