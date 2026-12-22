/**
 * #2637 — write commands must refuse, not replace, a JSON file they cannot parse.
 *
 * Spawns the built CLI so the exit code and the printed error are the ones a user sees.
 * For each affected file the command must exit non-zero, name the file and leave its
 * bytes unchanged. A missing file is still created and a UTF-8 BOM is tolerated.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const cliEntry = resolve(process.cwd(), 'packages/squad-cli/dist/cli-entry.js');
const cliBuilt = existsSync(cliEntry);

// The example from docs/…/team-state-storage.md that started #2637: a comment is not JSON.
const COMMENTED = '// .squad/config.json\n{\n  "stateBackend": "orphan"\n}\n';
const TRAILING_COMMA = '{\n  "version": 1,\n  "stateBackend": "orphan",\n}\n';

let tmp = '';
let configHome = '';
let project = '';
let squad = '';
let peer = '';

async function runSquad(args: string[]): Promise<{ code: number; output: string }> {
  try {
    const r = await execFileAsync('node', [cliEntry, ...args], {
      cwd: project,
      env: {
        ...process.env,
        NODE_NO_WARNINGS: '1',
        NO_COLOR: '1',
        CI: '1',
        APPDATA: configHome,
        LOCALAPPDATA: configHome,
        XDG_CONFIG_HOME: configHome,
      },
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { code: 0, output: `${r.stdout}\n${r.stderr}` };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : 1, output: `${e.stdout ?? ''}\n${e.stderr ?? ''}` };
  }
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'squad-2637-'));
  configHome = join(tmp, 'config-home');
  mkdirSync(configHome, { recursive: true });
  peer = join(tmp, 'peer');
  mkdirSync(join(peer, '.squad'), { recursive: true });
  writeFileSync(join(peer, '.squad', 'manifest.json'), JSON.stringify({
    name: 'peer', capabilities: ['x'], accepts: ['issues'], contact: { repo: 'o/peer' },
  }));
});

beforeEach(() => {
  project = join(tmp, `project-${Math.random().toString(36).slice(2)}`);
  squad = join(project, '.squad');
  mkdirSync(squad, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: project });
  writeFileSync(join(squad, 'team.md'), '# Team\n\n## Members\n\n| Name | Role |\n|---|---|\n| Scribe | Scribe |\n');
});

afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe.skipIf(!cliBuilt)('write commands refuse an unparseable JSON file (#2637)', () => {
  const cases: Array<{ name: string; file: string; content: string; args: () => string[] }> = [
    { name: 'config model', file: 'config.json', content: COMMENTED, args: () => ['config', 'model', 'claude-sonnet-5.5'] },
    { name: 'economy on', file: 'config.json', content: TRAILING_COMMA, args: () => ['economy', 'on'] },
    { name: 'externalize', file: 'config.json', content: TRAILING_COMMA, args: () => ['externalize'] },
    { name: 'init --state-backend', file: 'config.json', content: TRAILING_COMMA, args: () => ['init', '--state-backend', 'orphan', '--no-workflows'] },
    { name: 'registry add', file: 'squad-registry.json', content: '[\n  { "name": "a", "path": "/a" },\n]\n', args: () => ['registry', 'add', 'peer', peer] },
    { name: 'upstream add', file: 'upstream.json', content: '{ "upstreams": [ { "name": "a" } ], }\n', args: () => ['upstream', 'add', peer, '--name', 'peer'] },
    { name: 'plugin marketplace add', file: join('plugins', 'marketplaces.json'), content: '<<<<<<< HEAD\n{ "marketplaces": [] }\n=======\n{}\n>>>>>>> other\n', args: () => ['plugin', 'marketplace', 'add', 'owner/repo'] },
  ];

  for (const c of cases) {
    it(`squad ${c.name}: exits non-zero, names ${c.file} and leaves it byte-for-byte unchanged`, async () => {
      const target = join(squad, c.file);
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, c.content);
      // Externalize must stop before moving anything out of .squad/.
      writeFileSync(join(squad, 'decisions.md'), '# Decisions\n');

      const r = await runSquad(c.args());

      expect(r.code, r.output).not.toBe(0);
      expect(r.output).toContain(target);
      expect(r.output).toMatch(/not valid JSON/);
      expect(readFileSync(target, 'utf-8')).toBe(c.content);
      expect(existsSync(join(squad, 'decisions.md')), 'state must not be moved').toBe(true);
    }, 90_000);
  }

  it('init --state-backend refuses before scaffolding anything, without a stack trace', async () => {
    writeFileSync(join(squad, 'config.json'), TRAILING_COMMA);
    const r = await runSquad(['init', '--state-backend', 'orphan', '--no-workflows']);
    expect(r.code, r.output).not.toBe(0);
    expect(r.output).not.toMatch(/^\s+at .+\(.+:\d+:\d+\)$/m);
    expect(existsSync(join(project, '.github', 'agents', 'squad.agent.md'))).toBe(false);
  }, 90_000);

  it('init --mode remote refuses an unparseable config and keeps other settings of a valid one', async () => {
    const config = join(squad, 'config.json');
    writeFileSync(config, TRAILING_COMMA);
    const refused = await runSquad(['init', '--mode', 'remote', peer]);
    expect(refused.code, refused.output).not.toBe(0);
    expect(refused.output).toContain(config);
    expect(readFileSync(config, 'utf-8')).toBe(TRAILING_COMMA);

    writeFileSync(config, '{ "version": 1, "defaultModel": "claude-sonnet-5.5" }\n');
    const ok = await runSquad(['init', '--mode', 'remote', peer]);
    expect(ok.code, ok.output).toBe(0);
    expect(JSON.parse(readFileSync(config, 'utf-8'))).toMatchObject({ version: 1, defaultModel: 'claude-sonnet-5.5', projectKey: null });
  }, 120_000);

  it('a missing config.json is still created', async () => {
    const r = await runSquad(['config', 'model', 'claude-sonnet-5.5']);
    expect(r.code, r.output).toBe(0);
    expect(JSON.parse(readFileSync(join(squad, 'config.json'), 'utf-8'))).toMatchObject({ version: 1, defaultModel: 'claude-sonnet-5.5' });
  }, 90_000);

  it('a missing marketplaces.json is still created', async () => {
    const r = await runSquad(['plugin', 'marketplace', 'add', 'owner/repo']);
    expect(r.code, r.output).toBe(0);
    const data = JSON.parse(readFileSync(join(squad, 'plugins', 'marketplaces.json'), 'utf-8'));
    expect(data.marketplaces.map((m: { source: string }) => m.source)).toEqual(['owner/repo']);
  }, 90_000);

  it('a UTF-8 BOM is tolerated and the other settings are kept', async () => {
    writeFileSync(join(squad, 'config.json'), '\uFEFF{\n  "version": 1,\n  "stateBackend": "orphan"\n}\n');
    const r = await runSquad(['config', 'model', 'claude-sonnet-5.5']);
    expect(r.code, r.output).toBe(0);
    expect(JSON.parse(readFileSync(join(squad, 'config.json'), 'utf-8'))).toEqual({
      version: 1, stateBackend: 'orphan', defaultModel: 'claude-sonnet-5.5',
    });
  }, 90_000);
});
