import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { claudeCodeAdapter, normalizeClaudeCode, CLAUDE_EVENT_MAP } from '../server/adapters/claude-code/index.ts';
import { getAdapter, listAdapters, listProviders, registerAdapter, resetAdapters } from '../server/adapters/index.ts';
import { OfficeEngine } from '../shared/engine.ts';
import type { NormalizedEvent } from '../shared/protocol.ts';
import { classifyToolError, sanitizePayload } from '../integrations/claude-code/hook.mjs';

const NOW = 1_780_000_000_000;
const SID = '29cd8c38-26aa-4aaf-921a-80f9a9d36971';

function env(payload: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { v: 1, source: 'hook', ts: NOW, payload, ...extra };
}

function one(payload: Record<string, unknown>, extra: Record<string, unknown> = {}): NormalizedEvent {
  const out = normalizeClaudeCode(env(payload, extra), NOW);
  expect(out).toHaveLength(1);
  return out[0];
}

describe('envelope validation', () => {
  const base = { hook_event_name: 'Stop', session_id: SID };

  it('accepts a valid envelope', () => {
    expect(normalizeClaudeCode(env(base), NOW)).toHaveLength(1);
  });

  it.each([
    ['null', null],
    ['string', 'hello'],
    ['array', [env(base)]],
    ['wrong version', { ...env(base), v: 2 }],
    ['missing version', { source: 'hook', ts: NOW, payload: base }],
    ['bad source', { ...env(base), source: 'browser' }],
    ['payload not object', { ...env(base), payload: 'x' }],
    ['payload array', { ...env(base), payload: [base] }],
  ])('rejects %s', (_name, body) => {
    expect(normalizeClaudeCode(body, NOW)).toEqual([]);
  });

  it('uses the hook timestamp when within ±1 day, else the receive time', () => {
    expect(one(base, { ts: NOW - 5_000 }).ts).toBe(NOW - 5_000);
    expect(one(base, { ts: NOW - 2 * 86_400_000 }).ts).toBe(NOW);
    expect(one(base, { ts: NOW + 2 * 86_400_000 }).ts).toBe(NOW);
    expect(one(base, { ts: Number.NaN }).ts).toBe(NOW);
    expect(one(base, { ts: '123' }).ts).toBe(NOW);
  });

  it('validates session_id, agent_id and tool_name', () => {
    expect(normalizeClaudeCode(env({ ...base, session_id: '../etc/passwd' }), NOW)).toEqual([]);
    expect(normalizeClaudeCode(env({ ...base, session_id: '' }), NOW)).toEqual([]);
    expect(normalizeClaudeCode(env({ ...base, session_id: 'x'.repeat(129) }), NOW)).toEqual([]);
    expect(normalizeClaudeCode(env({ ...base, session_id: 42 }), NOW)).toEqual([]);
    expect(normalizeClaudeCode(env({ ...base, agent_id: 'bad id!' }), NOW)).toEqual([]);
    const ev = one({ ...base, hook_event_name: 'PreToolUse', tool_name: 'rm -rf /' });
    expect(ev.toolName).toBeUndefined();
    expect(one({ ...base, hook_event_name: 'PreToolUse', tool_name: 'mcp__github__create_issue' }).toolName).toBe(
      'mcp__github__create_issue',
    );
  });

  it('caps and cleans strings', () => {
    const ev = one({
      ...base,
      hook_event_name: 'PreToolUse',
      tool_name: 'Agent',
      tool_detail: { description: 'a\u0000b\u202e' + 'x'.repeat(300), subagent_type: 'Explore' },
      model: 'm'.repeat(500),
    });
    expect(ev.detail!.length).toBeLessThanOrEqual(100);
    expect(ev.detail).not.toContain(String.fromCharCode(0));
    expect(ev.detail).not.toContain(String.fromCharCode(0x202e));
    expect(ev.model!.length).toBeLessThanOrEqual(100);
  });

  it('returns [] for unknown events and never throws', () => {
    expect(normalizeClaudeCode(env({ ...base, hook_event_name: 'SomethingNew' }), NOW)).toEqual([]);
    expect(normalizeClaudeCode(env({ ...base, hook_event_name: '__proto__' }), NOW)).toEqual([]);
    expect(normalizeClaudeCode(env({ ...base, hook_event_name: 'toString' }), NOW)).toEqual([]);
    const evil = { v: 1, source: 'hook', ts: NOW, get payload() { throw new Error('boom'); } };
    expect(normalizeClaudeCode(evil, NOW)).toEqual([]);
  });
});

describe('event mapping', () => {
  const expected: Record<string, string> = {
    SessionStart: 'session.start',
    SessionEnd: 'session.end',
    UserPromptSubmit: 'prompt.submit',
    PreToolUse: 'tool.start',
    PostToolUse: 'tool.end',
    PostToolUseFailure: 'tool.error',
    PermissionRequest: 'permission.request',
    PermissionDenied: 'permission.denied',
    Notification: 'notification',
    Stop: 'turn.stop',
    StopFailure: 'turn.error',
    SubagentStart: 'subagent.start',
    SubagentStop: 'subagent.stop',
    PreCompact: 'compact',
    TaskCreated: 'task.created',
    TaskCompleted: 'task.completed',
  };

  it.each(Object.entries(expected))('%s -> %s', (hook, kind) => {
    const ev = one({ hook_event_name: hook, session_id: SID, cwd: 'C:\\Users\\dev\\projects\\demo-app' });
    expect(ev.kind).toBe(kind);
    expect(ev.provider).toBe('claude-code');
    expect(ev.sessionId).toBe(SID);
    expect(ev.projectName).toBe('demo-app');
    expect(ev.projectPath).toBe('C:\\Users\\dev\\projects\\demo-app');
    expect(ev.agentName).toBeUndefined();
    expect(ev.agentRole).toBeUndefined();
    expect(ev.simulated).toBeUndefined();
  });

  it('covers exactly the documented events', () => {
    expect(CLAUDE_EVENT_MAP).toEqual(expected);
  });

  it('maps fields per event', () => {
    expect(one({ hook_event_name: 'SessionStart', session_id: SID, source: 'resume', model: 'claude-opus' })).toMatchObject({
      reason: 'resume',
      model: 'claude-opus',
    });
    expect(one({ hook_event_name: 'SessionEnd', session_id: SID, reason: 'prompt_input_exit' }).reason).toBe('prompt_input_exit');
    expect(one({ hook_event_name: 'Notification', session_id: SID, notification_type: 'permission_prompt' }).notificationType).toBe(
      'permission_prompt',
    );
    expect(one({ hook_event_name: 'StopFailure', session_id: SID, error_kind: 'rate_limit' }).errorKind).toBe('rate_limit');
    const err = one({
      hook_event_name: 'PostToolUseFailure',
      session_id: SID,
      tool_name: 'Bash',
      tool_use_id: 'toolu_1',
      error_kind: 'not_found',
      is_interrupt: false,
    });
    expect(err).toMatchObject({ toolName: 'Bash', toolUseId: 'toolu_1', errorKind: 'not_found', isInterrupt: false });
    const sub = one({ hook_event_name: 'SubagentStart', session_id: SID, agent_id: 'a5a95e46153c7dc1b', agent_type: 'Explore' });
    expect(sub).toMatchObject({ agentId: 'a5a95e46153c7dc1b', agentType: 'Explore' });
    const agentTool = one({
      hook_event_name: 'PreToolUse',
      session_id: SID,
      tool_name: 'Agent',
      tool_detail: { description: 'Review auth module', subagent_type: 'code-reviewer' },
    });
    expect(agentTool).toMatchObject({ detail: 'Review auth module', subagentType: 'code-reviewer' });
    const fileTool = one({ hook_event_name: 'PreToolUse', session_id: SID, tool_name: 'Read', tool_detail: { file: 'C:/x/secret/notes.md' } });
    expect(fileTool.detail).toBe('notes.md');
    // A description on a non-Agent tool is ignored.
    expect(one({ hook_event_name: 'PreToolUse', session_id: SID, tool_name: 'Bash', tool_detail: { description: 'rm stuff' } }).detail).toBeUndefined();
  });

  it('marks simulator events as simulated', () => {
    expect(one({ hook_event_name: 'Stop', session_id: SID }, { source: 'simulator' }).simulated).toBe(true);
  });
});

describe('privacy', () => {
  const SECRETS = [
    'SECRET_PROMPT_TEXT',
    'SECRET_TOOL_INPUT',
    'SECRET_TOOL_RESPONSE',
    'SECRET_LAST_MESSAGE',
    'SECRET_NOTIFICATION_MESSAGE',
    'SECRET_ERROR_TEXT',
    'SECRET_TRANSCRIPT',
    'SECRET_COMMAND',
  ];
  const raw = {
    session_id: SID,
    transcript_path: '/home/u/SECRET_TRANSCRIPT.jsonl',
    agent_transcript_path: '/home/u/SECRET_TRANSCRIPT_2.jsonl',
    cwd: '/home/u/project',
    prompt: 'SECRET_PROMPT_TEXT',
    tool_name: 'Bash',
    tool_input: { command: 'SECRET_COMMAND', description: 'SECRET_TOOL_INPUT' },
    tool_response: { stdout: 'SECRET_TOOL_RESPONSE' },
    last_assistant_message: 'SECRET_LAST_MESSAGE',
    message: 'SECRET_NOTIFICATION_MESSAGE',
    error: 'SECRET_ERROR_TEXT: something failed',
    reason: 'SECRET_ERROR_TEXT free text reason',
    is_interrupt: false,
  };
  const events = Object.keys(CLAUDE_EVENT_MAP);

  it.each(events)('a RAW %s payload posted directly leaks nothing', (hook) => {
    const out = normalizeClaudeCode(env({ ...raw, hook_event_name: hook }), NOW);
    expect(out).toHaveLength(1);
    const json = JSON.stringify(out);
    for (const s of SECRETS) expect(json).not.toContain(s);
  });

  it.each(events)('the hook sanitizer drops secrets for %s', (hook) => {
    const sanitized = sanitizePayload({ ...raw, hook_event_name: hook }, { shareFileNames: true });
    const json = JSON.stringify(sanitized);
    for (const s of SECRETS) expect(json).not.toContain(s);
  });

  it('keeps only the Agent description, never the subagent prompt', () => {
    const s = sanitizePayload({
      ...raw,
      hook_event_name: 'PreToolUse',
      tool_name: 'Agent',
      tool_input: { description: 'Read a.txt content', prompt: 'SECRET_PROMPT_TEXT', subagent_type: 'general-purpose' },
    });
    expect(s?.tool_detail).toEqual({ description: 'Read a.txt content', subagent_type: 'general-purpose' });
    expect(JSON.stringify(s)).not.toContain('SECRET_PROMPT_TEXT');
  });

  it('shares file basenames only when enabled', () => {
    const p = { session_id: SID, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'C:\\secret\\dir\\app.ts', old_string: 'x' } };
    expect(sanitizePayload(p)?.tool_detail).toBeUndefined();
    expect(sanitizePayload(p, { shareFileNames: true })?.tool_detail).toEqual({ file: 'app.ts' });
  });

  it('classifies tool errors locally', () => {
    expect(classifyToolError('File does not exist. Note: ...', false)).toBe('not_found');
    expect(classifyToolError('EACCES: permission denied', false)).toBe('permission');
    expect(classifyToolError('Command timed out after 120s', false)).toBe('timeout');
    expect(classifyToolError('anything', true)).toBe('interrupted');
    expect(classifyToolError('InputValidationError: bad', false)).toBe('invalid_input');
    expect(classifyToolError('weird', false)).toBe('other');
    expect(classifyToolError({ nope: 1 }, false)).toBe('other');
  });

  it('accepts StopFailure categories only', () => {
    expect(sanitizePayload({ session_id: SID, hook_event_name: 'StopFailure', error: 'rate_limit' })?.error_kind).toBe('rate_limit');
    expect(sanitizePayload({ session_id: SID, hook_event_name: 'StopFailure', error: 'Some free text' })?.error_kind).toBeUndefined();
  });

  it('rejects non-events', () => {
    expect(sanitizePayload(null)).toBeNull();
    expect(sanitizePayload([])).toBeNull();
    expect(sanitizePayload({ session_id: SID })).toBeNull();
    expect(sanitizePayload({ hook_event_name: 'Stop' })).toBeNull();
  });
});

describe('registry', () => {
  it('exposes claude-code and stubs', () => {
    resetAdapters();
    expect(getAdapter('claude-code')).toBe(claudeCodeAdapter);
    expect(listProviders()).toEqual(['claude-code', 'codex']);
    const ids = listAdapters().map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(['claude-code', 'codex', 'opencode', 'gemini-cli', 'openclaw']));
    expect(getAdapter('opencode')).toBeUndefined();
    expect(listAdapters().find((a) => a.id === 'opencode')!.normalize({}, NOW)).toEqual([]);
    expect(getAdapter('nope')).toBeUndefined();
  });

  it('allows registering an adapter', () => {
    registerAdapter({ id: 'opencode', displayName: 'OpenCode (test)', implemented: true, normalize: () => [] });
    expect(getAdapter('opencode')?.displayName).toBe('OpenCode (test)');
    expect(listProviders()).toContain('opencode');
    resetAdapters();
    expect(getAdapter('opencode')).toBeUndefined();
  });
});

describe('fixture replay: real Claude Code 2.1.336 session with 3 parallel subagents', () => {
  const lines = fs
    .readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'claude-code-3-subagents.jsonl'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as { offsetMs: number; payload: Record<string, unknown> });

  function replay() {
    let clock = NOW;
    const engine = new OfficeEngine({}, () => clock);
    const all: NormalizedEvent[] = [];
    const sanitizedJson: string[] = [];
    for (const { offsetMs, payload } of lines) {
      clock = NOW + offsetMs;
      const sanitized = sanitizePayload(payload);
      expect(sanitized).not.toBeNull();
      sanitizedJson.push(JSON.stringify(sanitized));
      const events = claudeCodeAdapter.normalize({ v: 1, source: 'hook', ts: clock, payload: sanitized }, clock);
      expect(events).toHaveLength(1);
      for (const ev of events) {
        all.push(ev);
        engine.ingest(ev);
      }
    }
    return { engine, all, sanitizedJson, end: clock };
  }

  it('produces 1 main agent and 3 distinct subagents', () => {
    const { engine } = replay();
    const agents = engine.snapshot().agents;
    const main = agents.filter((a) => a.kind === 'main');
    const subs = agents.filter((a) => a.kind === 'subagent');
    expect(main).toHaveLength(1);
    expect(subs).toHaveLength(3);
    expect(new Set(subs.map((s) => s.key)).size).toBe(3);
    expect(new Set(agents.map((a) => a.deskIndex)).size).toBe(4);
    expect(new Set(agents.map((a) => a.name)).size).toBe(4);
    for (const s of subs) {
      expect(s.parentKey).toBe(main[0].key);
      expect(s.role).toBe('general-purpose');
    }
  });

  it('gives each subagent the Agent tool description as its task', () => {
    const { engine } = replay();
    const subs = engine.snapshot().agents.filter((a) => a.kind === 'subagent');
    const byId = Object.fromEntries(subs.map((s) => [s.agentId, s.currentTask]));
    expect(byId).toEqual({
      a5a95e46153c7dc1b: 'Read a.txt content',
      a5307214be2ef44e5: 'Read b.txt content',
      ab29debabfe61a385: 'Read c.txt content',
    });
  });

  it('records the Read failure on the main agent and ends disconnected', () => {
    const { engine } = replay();
    const main = engine.snapshot().agents.find((a) => a.kind === 'main')!;
    expect(main.errorCount).toBe(1);
    expect(main.lastError).toMatchObject({ tool: 'Read', kind: 'not_found' });
    expect(main.state).toBe('disconnected');
    expect(main.projectName).toBe('demo-app');
    for (const s of engine.snapshot().agents.filter((a) => a.kind === 'subagent')) {
      expect(s.errorCount).toBe(0);
      expect(s.state).toBe('disconnected');
    }
  });

  it('never forwards prompts, tool inputs/outputs, messages or transcript paths', () => {
    const { all, sanitizedJson } = replay();
    const forbidden = ['Launch exactly three', 'Reply with its content', 'hello alpha', 'File does not exist', 'transcript', '.jsonl', 'zzz_missing', 'scratch'];
    for (const json of [...sanitizedJson, JSON.stringify(all)]) {
      for (const f of forbidden) expect(json).not.toContain(f);
    }
  });
});

describe('HIVE squad signal', () => {
  const prompt = (text: string) =>
    sanitizePayload({ session_id: SID, hook_event_name: 'UserPromptSubmit', prompt: text });
  const skill = (name: string, args?: string) =>
    sanitizePayload({ session_id: SID, hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: name, args } });

  it('reads the squad from a typed /open-squad and never forwards the prompt', () => {
    const s = prompt('/open-squad dev  e depois revisa o PR');
    expect(s?.squad).toBe('dev');
    expect(JSON.stringify(s)).not.toContain('revisa');
  });

  it('reads the squad from the Skill tool call', () => {
    expect(skill('open-squad', 'infra')?.squad).toBe('infra');
    expect(skill('open-squad', ' marketing extra ')?.squad).toBe('marketing');
  });

  it('/close-squad sends the session back to the orchestrator', () => {
    expect(prompt('/close-squad dev')?.squad).toBe('orchestrator');
    expect(skill('close-squad', 'dev')?.squad).toBe('orchestrator');
  });

  it('ignores unknown squads, other skills and prompts that only mention the command', () => {
    expect(prompt('/open-squad hacker')?.squad).toBeUndefined();
    expect(prompt('roda o /open-squad dev')?.squad).toBeUndefined();
    expect(skill('start-issue', 'dev')?.squad).toBeUndefined();
    expect(sanitizePayload({ session_id: SID, hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'open-squad', args: 'dev' } })?.squad).toBeUndefined();
  });

  it('the adapter validates the squad again', () => {
    expect(one({ hook_event_name: 'UserPromptSubmit', session_id: SID, squad: 'cs' }).squad).toBe('cs');
    expect(one({ hook_event_name: 'UserPromptSubmit', session_id: SID, squad: 'root' }).squad).toBeUndefined();
  });
});

describe('HIVE product tag', () => {
  const root = '/Volumes/SSD Externo/Vello Suite/Projetos';
  const tool = (tool_name: string, tool_input: Record<string, unknown>) =>
    sanitizePayload({ session_id: SID, hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: `${root}/Vello HQ` });

  it('takes the floor from the paths a tool touches, never forwarding them', () => {
    const s = tool('Edit', { file_path: `${root}/Vello Suite/src/app.ts` });
    expect(s?.product).toBe('suite');
    expect(JSON.stringify(s)).not.toContain('app.ts');
    expect(tool('Grep', { path: `${root}/Vello Connect/src` })?.product).toBe('connect');
    expect(tool('Read', { file_path: `${root}/Vello HQ/CLAUDE.md` })?.product).toBe('hq');
  });

  it('a shell command goes to the folder it names first', () => {
    expect(tool('Bash', { command: `cd "${root}/Vello Connect" && cat "${root}/Vello HQ/x"` })?.product).toBe('connect');
    expect(tool('Bash', { command: `ls "${root}/Vello HQ" "${root}/Vello Suite"` })?.product).toBe('hq');
  });

  it('the outer "Vello Suite" folder and unrelated folders are not a product', () => {
    expect(tool('Bash', { command: `cd "${root}/hive-office" && npm test` })?.product).toBeUndefined();
    expect(tool('Read', { file_path: `${root}/Vello Suite Backup/a.md` })?.product).toBeUndefined();
  });

  it('the session folder only counts on SessionStart', () => {
    const cwd = `${root}/Vello Connect`;
    expect(sanitizePayload({ session_id: SID, hook_event_name: 'SessionStart', cwd })?.product).toBe('connect');
    expect(sanitizePayload({ session_id: SID, hook_event_name: 'UserPromptSubmit', cwd, prompt: 'oi' })?.product).toBeUndefined();
  });
});

it('matches a path with an escaped space', () => {
  const s = sanitizePayload({ session_id: SID, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls /x/Projetos/Vello\\ Connect/src' } });
  expect(s?.product).toBe('connect');
});

it('sends the session folder product with every event', () => {
  expect(sanitizePayload({ session_id: SID, hook_event_name: 'Stop', cwd: '/x/Projetos/Vello Suite' })?.session_product).toBe('suite');
  expect(sanitizePayload({ session_id: SID, hook_event_name: 'Stop', cwd: '/x/elsewhere' })?.session_product).toBeUndefined();
  expect(one({ hook_event_name: 'Stop', session_id: SID, session_product: 'connect' }).sessionProduct).toBe('connect');
});

describe('HIVE company floor', () => {
  const companies = [
    { name: 'Vello Suite', paths: ['/Volumes/SSD/Vello Suite'] },
    { name: 'Pixel Agência DIgital', paths: ['/Volumes/SSD/Pixel Agência DIgital/', '/Users/me/Claude/Projects/Pixel Agência Digital'] },
  ];
  const at = (cwd: string) => sanitizePayload({ session_id: SID, hook_event_name: 'Stop', cwd }, { companies })?.company;

  it('takes the company whose folder holds the session folder', () => {
    expect(at('/Volumes/SSD/Vello Suite/Projetos/Vello HQ')).toBe('Vello Suite');
    expect(at('/Volumes/SSD/Vello Suite')).toBe('Vello Suite');
    expect(at('/Volumes/SSD/Pixel Agência DIgital/Comercial')).toBe('Pixel Agência DIgital');
    expect(at('/Volumes/SSD/Pixel Agência DIgital/Comercial'.normalize('NFD'))).toBe('Pixel Agência DIgital');
    expect(at('/Users/me/Claude/Projects/Pixel Agência Digital')).toBe('Pixel Agência DIgital');
  });

  it('a sibling folder with the same prefix or any other folder is outside', () => {
    expect(at('/Volumes/SSD/Vello Suite Backup')).toBe('outside');
    expect(at('/Users/me/Downloads')).toBe('outside');
    expect(sanitizePayload({ session_id: SID, hook_event_name: 'Stop', cwd: '/x' })?.company).toBe('outside');
  });

  it('the adapter keeps the company name', () => {
    expect(one({ hook_event_name: 'Stop', session_id: SID, company: 'Belluz Home' }).company).toBe('Belluz Home');
  });
});

it('remembers the squad of a session across events', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { rememberSquad } = await import('../integrations/claude-code/hook.mjs');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hive-squads-')), 'squads');
  const first: Record<string, unknown> = { session_id: SID, squad: 'dev' };
  rememberSquad(dir, first);
  const later: Record<string, unknown> = { session_id: SID };
  rememberSquad(dir, later);
  expect(later.squad).toBe('dev');
  const other: Record<string, unknown> = { session_id: 'another-session' };
  rememberSquad(dir, other);
  expect(other.squad).toBeUndefined();
  fs.writeFileSync(path.join(dir, 'tampered'), 'root');
  const tampered: Record<string, unknown> = { session_id: 'tampered' };
  rememberSquad(dir, tampered);
  expect(tampered.squad).toBeUndefined();
  // Without /open-squad, the product folder picks the room; /open-squad still wins later.
  const suite: Record<string, unknown> = { session_id: 'in-suite', session_product: 'suite' };
  rememberSquad(dir, suite);
  expect(suite.squad).toBe('dev');
  const hq: Record<string, unknown> = { session_id: 'in-hq', session_product: 'hq' };
  rememberSquad(dir, hq);
  expect(hq.squad).toBe('orchestrator');
  rememberSquad(dir, { session_id: 'in-suite', squad: 'infra' });
  const again: Record<string, unknown> = { session_id: 'in-suite', session_product: 'suite' };
  rememberSquad(dir, again);
  expect(again.squad).toBe('infra');
});
