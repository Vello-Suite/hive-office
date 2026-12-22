/**
 * OpenAI Codex chat adapter.
 *
 * Each message runs, in the agent's project folder:
 *
 *   codex exec -s read-only --ephemeral --ignore-user-config --skip-git-repo-check
 *              -c approval_policy="on-request" -c approvals_reviewer="user"
 *              --json fork <session_id> -
 *
 * with the side-chat rules and the message on stdin. Why this shape:
 *  - fork: a copy of the agent's thread answers, with its memory; the thread running in the
 *    terminal or the app is never touched.
 *  - --ephemeral: the copy is not saved (no extra sessions in `codex resume`).
 *  - -s read-only: the copy's shell can read but not write, even when the original thread runs
 *    with workspace-write (checked against Codex 0.179).
 *  - --ignore-user-config: no MCP servers, hooks or project trust from config.toml.
 *  - on-request + reviewer "user": anything outside the sandbox needs approval, and `codex exec`
 *    rejects every approval request, so writes and connector calls fail closed. Set explicitly so
 *    a thread saved with another reviewer (auto review) cannot approve them.
 *  - AGENT_OFFICE_DISABLED=1, spawn without a shell, message via stdin: see run-cli.ts.
 *
 * ponytail: Codex has no tool allowlist (Claude's --tools). The ChatGPT account connectors stay
 * listed in the copy even with --disable apps; the lock is the approval rejection above. If a
 * Codex version runs connector tools without approval, this stops being read-only: re-check the
 * shape on every Codex upgrade.
 */
import { findCliBinary, runCliChat, type CliChatOptions, type LineParser } from './run-cli.ts';
import type { AgentChatAdapter, ChatRequest } from './types.ts';

export type CodexChatOptions = Partial<CliChatOptions>;

export function codexArgs(sessionId: string): string[] {
  return [
    'exec',
    '-s',
    'read-only',
    '--ephemeral',
    '--ignore-user-config',
    '--skip-git-repo-check',
    '-c',
    'approval_policy="on-request"',
    '-c',
    'approvals_reviewer="user"',
    '--json',
    'fork',
    sessionId,
    '-',
  ];
}

/** Codex has no system-prompt flag: the side-chat rules lead the message. */
export function codexPrompt(req: Pick<ChatRequest, 'message' | 'history' | 'locale'>): string {
  const lang = req.locale === 'pt-BR' ? 'Brazilian Portuguese' : 'English';
  const lines = [
    'This turn is a side chat opened from Agent Office 3D, a 3D view of the user\'s coding agents.',
    'You are a temporary copy of your thread: you remember the work so far, but nothing said or done here reaches your main thread.',
    'Only read: you may look at files, but do not edit files, run commands that change anything, or use connectors, apps or automations.',
    `Answer conversationally and briefly (at most about 120 words), in ${lang} unless the user writes in another language.`,
    '',
  ];
  if (req.history.length) {
    lines.push('Earlier in this side chat:');
    for (const t of req.history) lines.push(`${t.role === 'user' ? 'User' : 'You'}: ${t.text}`);
    lines.push('');
  }
  lines.push('The user says:', req.message);
  return lines.join('\n');
}

/**
 * Codex prints whole messages, not deltas. The reply is the last final_answer message (or the
 * last message when the CLI gives no phase), taken when the turn completes; commentary alone is
 * not an answer.
 */
function codexParser(): LineParser {
  let answer = '';
  let last = '';
  return (j) => {
    if (j.type === 'item.completed') {
      const item = j.item as { type?: unknown; text?: unknown; phase?: unknown } | undefined;
      if (item?.type !== 'agent_message' || typeof item.text !== 'string') return null;
      if (item.phase === 'final_answer') answer = item.text;
      else if (item.phase === undefined) last = item.text;
      return null;
    }
    if (j.type === 'turn.completed') {
      const text = answer || last;
      return text ? { final: text } : { failed: true };
    }
    if (j.type === 'turn.failed' || j.type === 'error') return { failed: true };
    return null;
  };
}

export function createCodexChat(opts: CodexChatOptions = {}): AgentChatAdapter {
  const cli: CliChatOptions = { ...opts, resolveBin: opts.resolveBin ?? (() => findCliBinary('codex', 'AGENT_OFFICE_CODEX_BIN')) };
  return {
    id: 'codex',
    displayName: 'OpenAI Codex CLI',
    implemented: true,
    send: (req, emit, signal) => runCliChat(req, emit, signal, cli, { args: codexArgs, input: codexPrompt(req), parser: codexParser() }),
  };
}
