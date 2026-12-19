import { describe, expect, it } from 'vitest';
import { getAdapter } from '../server/adapters/index.ts';
import { normalizeClaudeCode } from '../server/adapters/claude-code/index.ts';

const NOW = Date.UTC(2026, 11, 19, 3, 0, 0);

// Shape captured from codex-cli 0.179 (prompt, transcript and tool output left out).
const codexPreToolUse = {
  session_id: '01a28c41-e1a7-7012-bc43-a116d2cc070a',
  turn_id: '01a28c41-e53c-7443-9304-21d0c423fab1',
  cwd: '/Volumes/SSD Externo/Vello Suite/Projetos/Vello HQ',
  hook_event_name: 'PreToolUse',
  model: 'gpt-6.3-astra',
  permission_mode: 'default',
  tool_name: 'Bash',
  tool_use_id: 'exec-c72de72b-ccc2-45ad-aad0-979c56a99d6c',
};
const envelope = (payload: Record<string, unknown>) => ({ v: 1, source: 'hook', ts: NOW, payload });

describe('codex adapter', () => {
  it('is implemented and reads Codex hook events like Claude Code ones', () => {
    const codex = getAdapter('codex');
    expect(codex).toBeDefined();
    const [ev] = codex!.normalize(envelope(codexPreToolUse), NOW);
    expect(ev).toMatchObject({
      provider: 'codex',
      kind: 'tool.start',
      sessionId: codexPreToolUse.session_id,
      toolName: 'Bash',
      projectName: 'Vello HQ',
      agentName: 'Iris',
    });
  });

  it('names only the main Codex agent Iris, never a subagent', () => {
    const [ev] = getAdapter('codex')!.normalize(envelope({ ...codexPreToolUse, agent_id: 'sub-1', agent_type: 'worker' }), NOW);
    expect(ev.agentId).toBe('sub-1');
    expect(ev.agentName).toBeUndefined();
  });

  it('leaves Claude Code events untouched', () => {
    const [ev] = normalizeClaudeCode(envelope(codexPreToolUse), NOW);
    expect(ev.provider).toBe('claude-code');
    expect(ev.agentName).toBeUndefined();
  });
});
