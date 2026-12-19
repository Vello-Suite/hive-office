/**
 * Chat adapter registry. Claude Code and Codex are implemented; the others are listed as
 * "coming soon" and are never used.
 *
 * Adding one: create server/chat/<provider>.ts exporting an AgentChatAdapter with
 * implemented: true (see claude-code.ts and docs/agent-chat.md), then register it here in
 * place of its stub.
 */
import { createClaudeCodeChat } from './claude-code.ts';
import { createCodexChat } from './codex.ts';
import type { AgentChatAdapter } from './types.ts';

function stub(id: string, displayName: string): AgentChatAdapter {
  return {
    id,
    displayName,
    implemented: false,
    send: async (_req, emit) => emit({ type: 'error', code: 'unsupported_provider' }),
  };
}

export const plannedChatAdapters: readonly AgentChatAdapter[] = [
  stub('antigravity', 'Google Antigravity'),
];

export function createChatRegistry(extra: AgentChatAdapter[] = []): (providerId: string) => AgentChatAdapter | undefined {
  const map = new Map<string, AgentChatAdapter>();
  for (const a of plannedChatAdapters) map.set(a.id, a);
  map.set('claude-code', createClaudeCodeChat());
  map.set('codex', createCodexChat());
  for (const a of extra) map.set(a.id, a);
  return (id) => {
    const a = map.get(id);
    return a?.implemented ? a : undefined;
  };
}

export type { AgentChatAdapter, ChatRequest } from './types.ts';
