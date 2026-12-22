/**
 * Map ("cenário") definitions.
 *
 * Today there is exactly one playable map: the office described by ../layout.ts (walls, desks,
 * furniture, points of interest, obstacles). This interface is the seam for more maps later
 * (futuristic office, house, spaceship...). Nothing here promises they work: `status: 'planned'`
 * maps are shown on the "Próximas versões" board only and cannot be selected.
 */
export type MapStatus = 'available' | 'planned';

export interface MapDefinition {
  /** Stable id, e.g. 'office' (used in settings/URLs once there is more than one map). */
  id: string;
  /** i18n key of the map name (dictionary: src/i18n/app.ts, namespace "maps"). */
  nameKey: string;
  status: MapStatus;
  /** Number of desks the map offers (agents beyond that go to the lounge). 0 for planned maps. */
  desks: number;
}
