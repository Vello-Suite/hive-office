/**
 * Claude Code chat adapter.
 *
 * Each message runs, in the agent's project folder:
 *
 *   claude -p --resume <session_id> --fork-session --no-session-persistence
 *          --tools Read,Grep,Glob --strict-mcp-config --max-turns 4
 *          --output-format stream-json --include-partial-messages --verbose
 *          --append-system-prompt <side-chat rules>
 *
 * with the message on stdin. Why this shape:
 *  - --resume + --fork-session: a copy of the agent's session answers, with its full memory;
 *    the session running in the terminal is never touched.
 *  - --no-session-persistence: the copy is not saved (no extra sessions in `claude --resume`).
 *  - --tools Read,Grep,Glob + --strict-mcp-config: read-only, no shell, no edits, no MCP servers.
 *  - AGENT_OFFICE_DISABLED=1: the copy's own hooks don't show up as a new character.
 *  - spawn without a shell, arguments as an array, message via stdin: nothing is interpolated
 *    into a command line. Uses the Claude Code login already on this machine (no API key).
 */
import path from 'node:path';
import { isFile, runCliChat, type CliChatOptions, type LineParser } from './run-cli.ts';
import type { AgentChatAdapter, ChatRequest } from './types.ts';

export { CHAT_TIMEOUT_MS, type SpawnFn } from './run-cli.ts';

export type ClaudeChatOptions = Partial<CliChatOptions>;

export function systemPrompt(locale: 'en' | 'pt-BR'): string {
  const lang = locale === 'pt-BR' ? 'Brazilian Portuguese' : 'English';
  return [
    'You are answering a side chat opened from Agent Office 3D, a 3D view of the user\'s coding agents.',
    'This is a temporary copy of your session: you remember the work so far, but nothing said or done here reaches your main session.',
    'You can only read (Read, Grep, Glob). Do not try to edit files or run commands.',
    `Answer conversationally and briefly (at most about 120 words), in ${lang} unless the user writes in another language.`,
  ].join(' ');
}

export function buildPrompt(req: Pick<ChatRequest, 'message' | 'history'>): string {
  const lines: string[] = [];
  if (req.history.length) {
    lines.push('Earlier in this side chat:');
    for (const t of req.history) lines.push(`${t.role === 'user' ? 'User' : 'You'}: ${t.text}`);
    lines.push('');
  }
  lines.push('The user says:');
  lines.push(req.message);
  return lines.join('\n');
}

export function claudeArgs(sessionId: string, locale: 'en' | 'pt-BR'): string[] {
  return [
    '-p',
    '--resume',
    sessionId,
    '--fork-session',
    '--no-session-persistence',
    '--tools',
    'Read,Grep,Glob',
    '--strict-mcp-config',
    '--max-turns',
    '4',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--append-system-prompt',
    systemPrompt(locale),
  ];
}

/**
 * Find the real claude executable without going through a shell. On Windows the npm shim is
 * a .cmd (which needs cmd.exe), so prefer claude.exe on PATH or the binary behind the shim.
 */
export function findClaudeBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const override = env.AGENT_OFFICE_CLAUDE_BIN;
  if (override && path.isAbsolute(override) && isFile(override)) return override;
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const win = platform === 'win32';
  for (const dir of dirs) {
    if (win) {
      const exe = path.join(dir, 'claude.exe');
      if (isFile(exe)) return exe;
      const shim = path.join(dir, 'claude.cmd');
      if (isFile(shim)) {
        const behind = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
        if (isFile(behind)) return behind;
      }
    } else {
      const bin = path.join(dir, 'claude');
      if (isFile(bin)) return bin;
    }
  }
  if (win && env.USERPROFILE) {
    const native = path.join(env.USERPROFILE, '.local', 'bin', 'claude.exe');
    if (isFile(native)) return native;
  }
  return null;
}

/** One reply = text deltas from the stream, then the final `result` line. */
const claudeParser: LineParser = (j) => {
  if (j.type === 'stream_event') {
    const ev = j.event as { type?: string; delta?: { type?: string; text?: unknown } } | undefined;
    if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') return { delta: ev.delta.text };
    return null;
  }
  if (j.type === 'result') return j.is_error === true ? { failed: true } : { final: typeof j.result === 'string' ? j.result : '' };
  return null;
};

export function createClaudeCodeChat(opts: ClaudeChatOptions = {}): AgentChatAdapter {
  const cli: CliChatOptions = { ...opts, resolveBin: opts.resolveBin ?? (() => findClaudeBinary()) };
  return {
    id: 'claude-code',
    displayName: 'Claude Code',
    implemented: true,
    send: (req, emit, signal) =>
      runCliChat(req, emit, signal, cli, { args: (sessionId) => claudeArgs(sessionId, req.locale), input: buildPrompt(req), parser: claudeParser }),
  };
}
