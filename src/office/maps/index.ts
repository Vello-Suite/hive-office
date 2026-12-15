/**
 * Registry of maps. Only 'office' is implemented (its geometry lives in ../layout.ts and the
 * furniture renderers). The others are roadmap entries: listed so the "Próximas versões" board
 * and future settings can read one source, not working maps.
 */
import { DESK_COUNT } from '../../../shared/protocol.ts';
import type { MapDefinition } from './types.ts';

export type { MapDefinition, MapStatus } from './types.ts';

export const MAPS: readonly MapDefinition[] = [
  { id: 'office', nameKey: 'maps.office', status: 'available', desks: DESK_COUNT },
  { id: 'futuristic', nameKey: 'maps.futuristic', status: 'planned', desks: 0 },
  { id: 'house', nameKey: 'maps.house', status: 'planned', desks: 0 },
  { id: 'spaceship', nameKey: 'maps.spaceship', status: 'planned', desks: 0 },
];

export const DEFAULT_MAP_ID = 'office';

export function plannedMaps(): MapDefinition[] {
  return MAPS.filter((m) => m.status === 'planned');
}
