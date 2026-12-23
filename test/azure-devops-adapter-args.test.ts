/**
 * Azure DevOps adapter — az CLI argument construction.
 *
 * `az boards work-item show`, `az boards work-item update` and
 * `az repos pr update` look items up by ID and reject `--project`
 * ("unrecognized arguments"), so the adapters must not pass it there.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn(),
}));

import { execFileSync } from 'node:child_process';
import { AzureDevOpsAdapter } from '../packages/squad-sdk/src/platform/azure-devops.js';
import { ADODiscussionCommunicationAdapter } from '../packages/squad-sdk/src/platform/comms-ado-discussions.js';

const mockExec = vi.mocked(execFileSync);

const WORK_ITEM_JSON = JSON.stringify({
  id: 1,
  url: 'https://dev.azure.com/example/_apis/wit/workItems/1',
  fields: { 'System.Title': 'Item', 'System.State': 'Active', 'System.Tags': 'squad' },
});

function azCalls(subcommand: string[]): string[][] {
  return mockExec.mock.calls
    .filter(([cmd]) => cmd === 'az')
    .map(([, args]) => args as string[])
    .filter((args) => subcommand.every((part, i) => args[i] === part));
}

describe('AzureDevOpsAdapter az args', () => {
  let adapter: AzureDevOpsAdapter;

  beforeEach(() => {
    mockExec.mockReset();
    mockExec.mockImplementation(((_cmd: string, args?: readonly string[]) => {
      if (args?.[0] === 'boards' && args[1] === 'work-item' && args[2] === 'show') return WORK_ITEM_JSON;
      return '{}';
    }) as typeof execFileSync);
    adapter = new AzureDevOpsAdapter('example', 'ExampleProject', 'example-repo');
  });

  it('work-item show omits --project', async () => {
    await adapter.getWorkItem(1);
    const [args] = azCalls(['boards', 'work-item', 'show']);
    expect(args).toContain('--org');
    expect(args).not.toContain('--project');
  });

  it('work-item update omits --project for tags, comments and assignee', async () => {
    await adapter.addTag(1, 'go:yes');
    await adapter.removeTag(1, 'squad');
    await adapter.addComment(1, 'hello');
    await adapter.setAssignee(1, 'someone@example.com');
    const updates = azCalls(['boards', 'work-item', 'update']);
    expect(updates).toHaveLength(4);
    for (const args of updates) {
      expect(args).toContain('--org');
      expect(args).not.toContain('--project');
    }
  });

  it('repos pr update omits --project', async () => {
    await adapter.mergePullRequest(7);
    const [args] = azCalls(['repos', 'pr', 'update']);
    expect(args).toEqual(expect.arrayContaining(['--org', 'https://dev.azure.com/example']));
    expect(args).not.toContain('--project');
  });

  it('still passes --project to commands that accept it', async () => {
    mockExec.mockImplementation(((_cmd: string, args?: readonly string[]) => {
      if (args?.[1] === 'query') return '[]';
      return '{}';
    }) as typeof execFileSync);
    await adapter.listWorkItems({ state: 'open' });
    const [args] = azCalls(['boards', 'query']);
    expect(args).toEqual(expect.arrayContaining(['--project', 'ExampleProject']));
  });
});

describe('ADODiscussionCommunicationAdapter az args', () => {
  it('pollForReplies work-item show omits --project', async () => {
    mockExec.mockReset();
    mockExec.mockReturnValue(JSON.stringify({ id: 1, fields: {}, comments: [] }) as never);
    const comms = new ADODiscussionCommunicationAdapter('example', 'ExampleProject');
    await comms.pollForReplies({ threadId: '1', since: new Date(0) });
    const [args] = azCalls(['boards', 'work-item', 'show']);
    expect(args).toContain('--org');
    expect(args).not.toContain('--project');
  });
});
