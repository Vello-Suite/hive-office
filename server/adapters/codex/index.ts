import type { ProviderAdapter } from '../types.ts';
import { normalizeHookEvent } from '../claude-code/index.ts';

/** In the HIVE the Codex is Iris, the themes squad (squads/themes/AGENTS.md). */
export const CODEX_AGENT_NAME = 'Iris';

/**
 * Codex adapter: Codex hooks (~/.codex/hooks.json) run integrations/claude-code/hook.mjs with
 * `--provider codex`. Codex sends the Claude Code payload shape, so the same validation applies.
 */
export const codexAdapter: ProviderAdapter = {
  id: 'codex',
  displayName: 'OpenAI Codex',
  implemented: true,
  normalize: (body, receivedAt) => normalizeHookEvent('codex', body, receivedAt, CODEX_AGENT_NAME),
};
