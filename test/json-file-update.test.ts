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
} from '../packages/squad-sdk/src/config/index.js';
import { addRegistryEntry, removeRegistryEntry } from '../packages/squad-sdk/src/runtime/cross-squad.js';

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
});
