/** Pure helpers for the HIVE floor bar and squad map. */
import { roomKey, type AgentSnapshot, type Floor, type SquadId } from '../../../shared/protocol.ts';

/** Persona that runs each squad room (HIVE CLAUDE.md). */
export const SQUAD_PERSONA: Record<SquadId, string> = {
  orchestrator: 'Stamper',
  commercial: 'Victor',
  cs: 'Leah',
  marketing: 'Maya',
  product: 'Owen',
  finance: 'Clara',
  dev: 'Ethan',
  infra: 'Dean',
  operations: 'Harper',
  quality: 'Nora',
  intelligence: 'Rex',
  themes: 'Iris',
};

/** Rooms around the orchestrator on the map, top row then bottom row (6 + 5). */
export const MAP_ROWS: readonly (readonly SquadId[])[] = [
  ['commercial', 'cs', 'marketing', 'product', 'themes', 'finance'],
  ['dev', 'infra', 'operations', 'quality', 'intelligence'],
];

/** Floor shown when the service sends its floors: the first hive floor, else the first floor. */
export function defaultFloor(floors: readonly Floor[]): string | null {
  return (floors.find((f) => f.hive) ?? floors[0])?.name ?? null;
}

export interface Tally {
  agents: number;
  waiting: number;
}

/** Agents (still connected) and how many wait for the user, among those that pass `pred`. */
export function tally(agents: readonly AgentSnapshot[], pred: (a: AgentSnapshot) => boolean): Tally {
  let n = 0;
  let waiting = 0;
  for (const a of agents) {
    if (a.state === 'disconnected' || !pred(a)) continue;
    n += 1;
    if (a.state === 'waiting') waiting += 1;
  }
  return { agents: n, waiting };
}

/**
 * Desks are numbered per room, so a view that shows more than one room (e.g. "all projects")
 * would seat two agents at the same physical desk. Inside one room nothing changes; across rooms
 * a repeated desk moves to the next free one, for display only.
 */
export function seatAcrossRooms<T extends Pick<AgentSnapshot, 'key' | 'company' | 'squad' | 'deskIndex'>>(agents: T[]): T[] {
  if (new Set(agents.map(roomKey)).size <= 1) return agents;
  const taken = new Set<number>();
  const order = [...agents].sort((a, b) => a.deskIndex - b.deskIndex || a.key.localeCompare(b.key));
  const seat = new Map<string, number>();
  for (const a of order) {
    if (a.deskIndex < 0) continue;
    let d = a.deskIndex;
    while (taken.has(d)) d++;
    taken.add(d);
    seat.set(a.key, d);
  }
  return agents.map((a) => (seat.has(a.key) && seat.get(a.key) !== a.deskIndex ? { ...a, deskIndex: seat.get(a.key)! } : a));
}
