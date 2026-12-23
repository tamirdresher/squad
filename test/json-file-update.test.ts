/**
 * #2637 — writers must refuse, not replace, a JSON settings file they cannot parse.
 *
 * Covers the shared helper and every SDK writer that read-modify-writes
 * `.squad/config.json` or `squad-registry.json`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  JsonFileParseError,
  readJsonFileForUpdate,
  writeEconomyMode,
  writeModelProfile,
  writeModelPreference,
  writeAgentModelOverrides,
  writeReasoningEffort,
  writeAgentReasoningEffortOverrides,
  writeContextTier,
  writeAgentContextTierOverrides,
  readAgentModelOverrides,
  readAgentContextTierOverrides,
} from '../packages/squad-sdk/src/config/index.js';
import { addRegistryEntry, discoverFromRegistry, discoverFromUpstreams, removeRegistryEntry } from '../packages/squad-sdk/src/runtime/cross-squad.js';
import { loadDirConfig } from '../packages/squad-sdk/src/resolution.js';
import { resolveStateBackend } from '../packages/squad-sdk/src/state-backend.js';
import { resolveUpstreams } from '../packages/squad-sdk/src/upstream/index.js';
import { persistClients, readConfiguredClients } from '../packages/squad-cli/src/cli/core/clients.js';
import { execFileSync } from 'node:child_process';

const ISSUE_REPRO = '// .squad/config.json\n{\n  "stateBackend": "orphan"\n}\n';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'squad-json-update-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('readJsonFileForUpdate', () => {
  it('returns undefined for a missing, empty or whitespace-only file', () => {
    const file = join(dir, 'x.json');
    expect(readJsonFileForUpdate(file, 'object')).toBeUndefined();
    writeFileSync(file, ' \n');
    expect(readJsonFileForUpdate(file, 'object')).toBeUndefined();
  });

  it('strips a UTF-8 BOM before parsing', () => {
    const file = join(dir, 'x.json');
    writeFileSync(file, '\uFEFF{"stateBackend":"orphan"}');
    expect(readJsonFileForUpdate(file, 'object')).toEqual({ stateBackend: 'orphan' });
  });

  it.each([
    ['a comment', ISSUE_REPRO],
    ['a trailing comma', '{ "a": 1, }'],
    ['a missing comma', '{ "a": 1 "b": 2 }'],
    ['merge-conflict markers', '<<<<<<< HEAD\n{"a":1}\n=======\n{"a":2}\n>>>>>>> x\n'],
  ])('throws JsonFileParseError naming the file for %s', (_label, content) => {
    const file = join(dir, 'x.json');
    writeFileSync(file, content);
    expect(() => readJsonFileForUpdate(file, 'object')).toThrow(JsonFileParseError);
    expect(() => readJsonFileForUpdate(file, 'object')).toThrow(file);
  });

  it('rejects the wrong top-level shape', () => {
    const file = join(dir, 'x.json');
    writeFileSync(file, '[]');
    expect(() => readJsonFileForUpdate(file, 'object')).toThrow(/expected a JSON object/);
    writeFileSync(file, '{}');
    expect(() => readJsonFileForUpdate(file, 'array')).toThrow(/expected a JSON array/);
  });
});

describe('config.json writers leave an unparseable file unchanged', () => {
  const writers: Array<[string, (d: string) => void]> = [
    ['writeEconomyMode', (d) => writeEconomyMode(d, true)],
    ['writeModelProfile', (d) => writeModelProfile(d, 'balanced')],
    ['writeModelPreference', (d) => writeModelPreference(d, 'claude-sonnet-5.5')],
    ['writeAgentModelOverrides', (d) => writeAgentModelOverrides(d, { data: 'claude-sonnet-5.5' })],
    ['writeReasoningEffort', (d) => writeReasoningEffort(d, 'high')],
    ['writeAgentReasoningEffortOverrides', (d) => writeAgentReasoningEffortOverrides(d, { data: 'high' })],
    ['writeContextTier', (d) => writeContextTier(d, 'long_context')],
    ['writeAgentContextTierOverrides', (d) => writeAgentContextTierOverrides(d, { data: 'long_context' })],
  ];

  it.each(writers)('%s throws and keeps the bytes', (_name, write) => {
    const file = join(dir, 'config.json');
    writeFileSync(file, ISSUE_REPRO);
    expect(() => write(dir)).toThrow(JsonFileParseError);
    expect(readFileSync(file, 'utf-8')).toBe(ISSUE_REPRO);
  });

  it.each(writers)('%s keeps the other keys of a valid file', (_name, write) => {
    const file = join(dir, 'config.json');
    writeFileSync(file, JSON.stringify({ version: 1, stateBackend: 'orphan' }));
    write(dir);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toMatchObject({ version: 1, stateBackend: 'orphan' });
  });
});

describe('squad-registry.json writers', () => {
  const malformed = '[\n  { "name": "a", "path": "/a" },\n]\n';

  it('addRegistryEntry and removeRegistryEntry refuse a malformed registry', () => {
    const file = join(dir, 'squad-registry.json');
    writeFileSync(file, malformed);
    expect(() => addRegistryEntry(dir, 'b', '/b')).toThrow(JsonFileParseError);
    expect(() => removeRegistryEntry(dir, 'a')).toThrow(JsonFileParseError);
    expect(readFileSync(file, 'utf-8')).toBe(malformed);
  });

  it('addRegistryEntry keeps entries it does not recognise', () => {
    const file = join(dir, 'squad-registry.json');
    const peer = join(dir, 'peer');
    mkdirSync(join(peer, '.squad'), { recursive: true });
    writeFileSync(join(peer, '.squad', 'manifest.json'), JSON.stringify({
      name: 'peer', capabilities: ['x'], contact: { repo: 'o/peer' }, accepts: ['issues'],
    }));
    writeFileSync(file, JSON.stringify([{ name: 'a', path: '/a' }, { name: 'future', url: 'x' }]));
    expect(addRegistryEntry(dir, 'b', peer).added).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual([
      { name: 'a', path: '/a' },
      { name: 'future', url: 'x' },
      { name: 'b', path: peer },
    ]);
  });

  it('discoverFromRegistry skips null and non-object entries kept on disk', () => {
    const file = join(dir, 'squad-registry.json');
    const peer = join(dir, 'peer');
    mkdirSync(join(peer, '.squad'), { recursive: true });
    writeFileSync(join(peer, '.squad', 'manifest.json'), JSON.stringify({
      name: 'peer', capabilities: ['x'], contact: { repo: 'o/peer' }, accepts: ['issues'],
    }));
    writeFileSync(file, '\uFEFF' + JSON.stringify([null, 'x', 3, { name: 'peer', path: peer }]));
    expect(discoverFromRegistry(file).map(d => d.manifest.name)).toEqual(['peer']);
  });
});

describe('readers see the same data as the BOM-aware writers', () => {
  const BOM_CONFIG = '\uFEFF' + JSON.stringify({
    version: 1,
    teamRoot: '../team',
    agentModelOverrides: { a: 'claude-sonnet-5.5', b: 'gpt-6-sol' },
    agentContextTierOverrides: { a: 'long_context', b: 'default' },
  });

  it('per-agent overrides survive setting one agent on a BOM-prefixed config', () => {
    writeFileSync(join(dir, 'config.json'), BOM_CONFIG);
    expect(readAgentModelOverrides(dir)).toEqual({ a: 'claude-sonnet-5.5', b: 'gpt-6-sol' });
    writeAgentModelOverrides(dir, { ...readAgentModelOverrides(dir), a: 'claude-opus-5.6' });
    expect(readAgentModelOverrides(dir)).toEqual({ a: 'claude-opus-5.6', b: 'gpt-6-sol' });

    const { b: _cleared, ...rest } = readAgentContextTierOverrides(dir);
    writeAgentContextTierOverrides(dir, rest);
    expect(readAgentContextTierOverrides(dir)).toEqual({ a: 'long_context' });
  });

  it('loadDirConfig resolves teamRoot from a BOM-prefixed config', () => {
    writeFileSync(join(dir, 'config.json'), BOM_CONFIG);
    expect(loadDirConfig(dir)).toMatchObject({ version: 1, teamRoot: '../team' });
  });

  it('resolveStateBackend honours stateBackend in a BOM-prefixed config', () => {
    execFileSync('git', ['init', '-q', dir]);
    const squadDir = join(dir, '.squad');
    mkdirSync(squadDir);
    writeFileSync(join(squadDir, 'config.json'), '\uFEFF{"stateBackend":"orphan"}');
    expect(resolveStateBackend(squadDir, dir).name).toBe('orphan');
  });

  it('client readers and writers accept a BOM-prefixed config', () => {
    const file = join(dir, 'config.json');
    writeFileSync(file, '\uFEFF' + JSON.stringify({ version: 1, clients: ['copilot'] }));
    expect(readConfiguredClients(dir)).toEqual(['copilot']);
    persistClients(dir, ['copilot', 'claude']);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ version: 1, clients: ['copilot', 'claude'] });
  });

  it('resolveUpstreams inherits through BOM-prefixed root and nested upstream.json files', () => {
    const mkSquad = (root: string, upstreams?: object[]): string => {
      const sq = join(root, '.squad');
      mkdirSync(sq, { recursive: true });
      writeFileSync(join(sq, 'team.md'), '# team\n');
      if (upstreams) writeFileSync(join(sq, 'upstream.json'), '\uFEFF' + JSON.stringify({ upstreams }));
      return sq;
    };
    const synced = { added_at: '2026-01-01T00:00:00.000Z', last_synced: new Date().toISOString() };
    const repo = mkSquad(join(dir, 'repo'), [{ name: 'org', type: 'git', source: 'https://example.com/org.git', ...synced }]);
    const orgClone = join(repo, '_upstream_repos', 'org');
    const org = mkSquad(orgClone, [{ name: 'platform', type: 'git', source: 'https://example.com/platform.git', ...synced }]);
    mkSquad(join(org, '_upstream_repos', 'platform'));
    expect(resolveUpstreams(repo)!.upstreams.map((u) => [u.name, u.depth, u.status])).toEqual([['org', 1, 'ok'], ['platform', 2, 'ok']]);
  });
});

describe('discoverFromUpstreams', () => {
  it.each([
    ['null', 'null'],
    ['a null entry', '{"upstreams":[null]}'],
  ])('returns nothing instead of throwing for %s', (_label, content) => {
    writeFileSync(join(dir, 'upstream.json'), '\uFEFF' + content);
    expect(discoverFromUpstreams(dir)).toEqual([]);
  });

  it('skips invalid entries and still discovers valid peers', () => {
    const peer = join(dir, 'peer');
    mkdirSync(join(peer, '.squad'), { recursive: true });
    writeFileSync(join(peer, '.squad', 'manifest.json'), JSON.stringify({
      name: 'peer', capabilities: ['x'], contact: { repo: 'o/peer' }, accepts: ['issues'],
    }));
    writeFileSync(join(dir, 'upstream.json'), JSON.stringify({
      upstreams: [null, 'x', { type: 'git' }, { name: 'peer', type: 'local', source: peer }],
    }));
    expect(discoverFromUpstreams(dir).map(d => d.sourceRef)).toEqual(['peer']);
  });
});
