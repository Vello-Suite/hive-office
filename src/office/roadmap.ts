/**
 * "Próximas versões" — what the board in the office lists. Ideas, not promises: nothing here
 * is implemented yet. Keep in sync with ROADMAP.md. `credit` names who suggested the idea.
 */
export interface RoadmapItem {
  /** i18n key (dictionary: src/i18n/app.ts, namespace "roadmap"). */
  key: string;
  /** GitHub handle of the person who suggested it, shown on the board. */
  credit?: string;
}

export const ROADMAP: readonly RoadmapItem[] = [
  { key: 'roadmap.item.codex' },
  { key: 'roadmap.item.antigravity' },
  { key: 'roadmap.item.agents' },
  { key: 'roadmap.item.maps' },
  { key: 'roadmap.item.floors', credit: 'vellosuite' },
];
