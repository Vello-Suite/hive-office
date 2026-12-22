/**
 * Agent Office 3D — shared protocol.
 *
 * This file is the single contract between:
 *   - provider adapters (server/adapters/*) that turn raw provider events
 *     (e.g. Claude Code hook payloads) into NormalizedEvent objects,
 *   - the OfficeEngine (shared/engine.ts) that derives agent state,
 *   - the local service (server/*) that broadcasts snapshots over WebSocket,
 *   - the browser app (src/*), including the fully client-side demo mode.
 *
 * It must stay free of Node.js and DOM APIs so it can run everywhere.
 */

export const PROTOCOL_VERSION = 1;

/** Providers. Only 'claude-code' is implemented in v0.1; the rest are reserved for future adapters. */
export type ProviderId = 'claude-code' | 'codex' | 'opencode' | 'gemini-cli' | 'openclaw' | 'demo';

/**
 * Visual/semantic state of an agent.
 *  - available:    idle / relaxing / wandering (no active turn)
 *  - working:      actively running a turn (prompt submitted, tools running)
 *  - waiting:      blocked on the user (permission prompt, question, elicitation)
 *  - done:         just finished a turn / subagent finished (short celebration)
 *  - error:        a REAL failure event was received (e.g. StopFailure / API error)
 *  - disconnected: the session ended (SessionEnd) or the subagent left
 *  - unknown:      not enough information (e.g. no events for a long time while "working")
 */
export type AgentState = 'available' | 'working' | 'waiting' | 'done' | 'error' | 'disconnected' | 'unknown';

export const AGENT_STATES: readonly AgentState[] = [
  'available',
  'working',
  'waiting',
  'done',
  'error',
  'disconnected',
  'unknown',
] as const;

/**
 * HIVE squads. A session lands in the room of the squad it opened with
 * `/open-squad <name>`; a session that opened none stays in the orchestrator's room.
 */
export const SQUADS = [
  'orchestrator',
  'commercial',
  'cs',
  'marketing',
  'product',
  'finance',
  'dev',
  'infra',
  'operations',
  'quality',
  'intelligence',
  'themes',
] as const;

export type SquadId = (typeof SQUADS)[number];

export function isSquad(v: unknown): v is SquadId {
  return typeof v === 'string' && (SQUADS as readonly string[]).includes(v);
}

/**
 * Product tag of a Vello session: which product it is working on, taken from the
 * paths it touches (files, searches, shell commands).
 */
export const PRODUCTS = ['hq', 'suite', 'connect'] as const;

export type ProductId = (typeof PRODUCTS)[number];

export function isProduct(v: unknown): v is ProductId {
  return typeof v === 'string' && (PRODUCTS as readonly string[]).includes(v);
}

export type NormalizedEventKind =
  | 'session.start'
  | 'session.end'
  | 'prompt.submit'
  | 'tool.start'
  | 'tool.end'
  | 'tool.error'
  | 'permission.request'
  | 'permission.denied'
  | 'notification'
  | 'turn.stop'
  | 'turn.error'
  | 'subagent.start'
  | 'subagent.stop'
  | 'compact'
  | 'task.created'
  | 'task.completed';

/**
 * Provider-agnostic event. Adapters MUST only put privacy-safe data here:
 * no prompts, no file contents, no command lines, no tool arguments
 * (except an explicit, short, user-visible `detail` such as a subagent task title).
 */
export interface NormalizedEvent {
  provider: ProviderId;
  kind: NormalizedEventKind;
  /** Epoch milliseconds when the event happened (hook time), not when it was received. */
  ts: number;
  /** Provider session id (Claude Code: session_id). */
  sessionId: string;
  /** Present when the event happened inside a subagent / teammate (Claude Code: agent_id). */
  agentId?: string;
  /** Subagent type (Claude Code: agent_type, e.g. "Explore", "general-purpose"). */
  agentType?: string;
  /** Absolute working directory of the session. Kept local; UI shows only the basename by default. */
  projectPath?: string;
  /** Display name of the project (basename of projectPath). */
  projectName?: string;
  toolName?: string;
  toolUseId?: string;
  /** Short, privacy-safe, human readable detail (e.g. subagent task description). Max 120 chars. */
  detail?: string;
  /** For tool.start of a subagent-launching tool (Claude Code "Agent"/"Task"): requested subagent type. */
  subagentType?: string;
  /** notification: provider notification type (Claude Code: notification_type). */
  notificationType?: string;
  /** session.start source (startup/resume/clear/compact) or session.end reason. */
  reason?: string;
  /** tool.error / turn.error: short error category, never a raw message with user data. */
  errorKind?: string;
  /** tool.error: interrupted by the user (not a real failure). */
  isInterrupt?: boolean;
  /** Optional session title if the provider exposes one. */
  sessionTitle?: string;
  /** Model name if the provider exposes it (display only). */
  model?: string;
  /** Optional display name override (demo mode / future adapters). Real Claude Code events leave it empty. */
  agentName?: string;
  /** Optional role override (demo mode / future adapters). */
  agentRole?: string;
  /** True for events produced by demo mode or the simulator. Never set by real adapters. */
  simulated?: boolean;
  /** Squad the session switched to with this event (`/open-squad` or `/close-squad`). */
  squad?: SquadId;
  /** Product whose folder this event touched. */
  product?: ProductId;
  /** Product of the session folder: the tag of an agent first seen with this event. */
  sessionProduct?: ProductId;
  /** Company (floor) whose folder the session was opened in, from config.json; 'outside' when none. */
  company?: string;
}

export type ActivityLevel = 'info' | 'success' | 'warning' | 'error';

export interface ActivityEntry {
  id: string;
  ts: number;
  agentKey: string;
  agentName: string;
  sessionId: string;
  projectName?: string;
  kind: NormalizedEventKind;
  level: ActivityLevel;
  /** Stable i18n-friendly message key, e.g. "activity.toolStart". */
  messageKey: string;
  /** Interpolation params for messageKey (tool name, detail...). */
  params?: Record<string, string | number>;
  simulated?: boolean;
}

export type AgentKind = 'main' | 'subagent';

export interface AgentSnapshot {
  /** Unique key: `${provider}:${sessionId}` for main agents, `${provider}:${sessionId}:${agentId}` for subagents. */
  key: string;
  provider: ProviderId;
  kind: AgentKind;
  sessionId: string;
  agentId?: string;
  /** Key of the parent (main) agent for subagents. */
  parentKey?: string;
  /** Short unique identifier shown in the UI (e.g. "cc-29cd8c38" or "sa-a5a95e46"). */
  shortId: string;
  name: string;
  /** Role / function, when available (e.g. subagent type). */
  role?: string;
  /** Hex color "#rrggbb", deterministic per key. */
  color: string;
  /** Desk index in the office (0..DESK_COUNT-1) or -1 when no desk is free (lounge). */
  deskIndex: number;
  state: AgentState;
  /** Epoch ms of the last state change. */
  stateSince: number;
  /** Machine-readable reason for the current state (e.g. "tool.start", "inactivity"). */
  stateReason?: string;
  currentTool?: string;
  currentTask?: string;
  projectName?: string;
  projectPath?: string;
  model?: string;
  createdAt: number;
  lastEventAt: number;
  toolCount: number;
  errorCount: number;
  /** Epoch ms until which the UI should show a transient red "tool failed" badge. */
  toolErrorUntil?: number;
  lastError?: { ts: number; tool?: string; kind?: string };
  /** Most recent activity for this agent (newest first, capped). */
  recent: ActivityEntry[];
  simulated: boolean;
  /** Room of the agent. Subagents take their parent's squad when they start. */
  squad: SquadId;
  /** Floor: the company whose folder the session was opened in, or OUTSIDE_COMPANY. */
  company: string;
  /** Product tag. Subagents start with their parent's and follow their own work. */
  product?: ProductId;
}

/** Floor of sessions opened outside every company folder. */
export const OUTSIDE_COMPANY = 'outside';

/** Room an agent sits in: each company + squad pair is a full office with its own desks. */
export function roomKey(a: { company: string; squad: SquadId }): string {
  return `${a.company}\n${a.squad}`;
}

/** A company floor from config.json. `hive: true` floors open on the squad map. */
export interface Floor {
  name: string;
  hive: boolean;
}

/** Floors from the raw config.json `companies` list (invalid entries dropped). */
export function floorsFromConfig(companies: unknown): Floor[] {
  if (!Array.isArray(companies)) return [];
  const out: Floor[] = [];
  for (const c of companies) {
    if (typeof c !== 'object' || c === null) continue;
    const { name, hive } = c as { name?: unknown; hive?: unknown };
    if (typeof name !== 'string' || !name.trim() || out.some((f) => f.name === name)) continue;
    out.push({ name: name.slice(0, 80), hive: hive === true });
  }
  return out.slice(0, 50);
}

export interface OfficeSnapshot {
  agents: AgentSnapshot[];
  activity: ActivityEntry[];
  serverTime: number;
}

/* ------------------------------ Linear board -------------------------------- */

/** Issue on a squad room board (Linear, In Progress / In Review, label group `squad`). */
export interface BoardIssue {
  id: string;
  title: string;
  url: string;
  state: string;
}

/** ok = read from Linear; no-key = no key in the Keychain; error = Linear failed; off = not wired (demo). */
export type BoardStatus = 'ok' | 'no-key' | 'error' | 'off';

export interface Board {
  status: BoardStatus;
  issues: Partial<Record<SquadId, BoardIssue[]>>;
  updatedAt: number;
}

export const EMPTY_BOARD: Board = { status: 'off', issues: {}, updatedAt: 0 };
export const BOARD_MAX_PER_ROOM = 50;
const BOARD_STATUSES: BoardStatus[] = ['ok', 'no-key', 'error', 'off'];

/** Sanitizes a board from the wire; anything malformed is dropped, never guessed. */
export function sanitizeBoard(raw: unknown): Board {
  if (!raw || typeof raw !== 'object') return EMPTY_BOARD;
  const r = raw as Record<string, unknown>;
  const status = BOARD_STATUSES.includes(r.status as BoardStatus) ? (r.status as BoardStatus) : 'off';
  const issues: Board['issues'] = {};
  const src = r.issues && typeof r.issues === 'object' ? (r.issues as Record<string, unknown>) : {};
  for (const [squad, list] of Object.entries(src)) {
    if (!isSquad(squad) || !Array.isArray(list)) continue;
    const clean = list.map(sanitizeBoardIssue).filter((i): i is BoardIssue => i !== null).slice(0, BOARD_MAX_PER_ROOM);
    if (clean.length) issues[squad] = clean;
  }
  const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0;
  return { status, issues, updatedAt };
}

export function sanitizeBoardIssue(raw: unknown): BoardIssue | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const { id, title, url, state } = r;
  if (typeof id !== 'string' || !/^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/.test(id)) return null;
  if (typeof title !== 'string' || !title.trim()) return null;
  if (typeof url !== 'string' || !url.startsWith('https://linear.app/')) return null;
  if (typeof state !== 'string' || !state.trim()) return null;
  return { id, title: title.trim().slice(0, 200), url: url.slice(0, 500), state: state.trim().slice(0, 40) };
}

/* ---------------------------- WebSocket protocol --------------------------- */

export type ServerMessage =
  | {
      type: 'hello';
      protocol: number;
      serverVersion: string;
      /** Providers with an active adapter on this server. */
      providers: ProviderId[];
      /** Company floors (config.json order). The outside floor is implicit. */
      floors: Floor[];
      /** Linear board per squad room (absent from older servers). */
      board?: Board;
      snapshot: OfficeSnapshot;
    }
  | { type: 'board'; board: Board }
  | { type: 'agent.upsert'; agent: AgentSnapshot }
  | { type: 'agent.remove'; key: string }
  | { type: 'activity'; entry: ActivityEntry }
  | { type: 'pong'; serverTime: number };

/** The UI can only ping. The server never executes anything requested by clients. */
export type ClientMessage = { type: 'ping' };

/* --------------------------------- Office ---------------------------------- */

/** Number of desks in the office layout. The 3D scene must provide exactly this many desks. */
export const DESK_COUNT = 10;

/** Default local service port and host. The service listens on loopback only by default. */
export const DEFAULT_PORT = 4317;
export const DEFAULT_HOST = '127.0.0.1';

/** Header carrying the local ingest token (see ~/.agent-office-3d/config.json). */
export const TOKEN_HEADER = 'x-agent-office-token';

/** Character palette (pastel, readable on dark backgrounds). */
export const AGENT_COLORS = [
  '#77DD77', // brand green
  '#7FB8FF',
  '#FFB36B',
  '#E58CFF',
  '#FF8A8A',
  '#6EE7D8',
  '#FFE07A',
  '#B39DFF',
  '#9BE36D',
  '#FF9EC7',
] as const;
