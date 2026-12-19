/**
 * The office opens on the hive company's squad map. Inside a room this bar shows the way
 * back to the map, the room's name and its Linear board. Hidden on the map itself and when
 * the service sends no floors (demo mode, or no companies in config.json).
 */
import { useEffect } from 'react';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { defaultFloor, SQUAD_PERSONA } from './floors.ts';

export function RoomBar() {
  const t = useT();
  const serviceFloors = useOfficeStore((s) => s.connection.floors);
  const floor = useOfficeStore((s) => s.filters.floor ?? null);
  const room = useOfficeStore((s) => s.filters.room ?? null);
  const setFilters = useOfficeStore((s) => s.setFilters);
  const setBoardOpen = useOfficeStore((s) => s.setBoardOpen);
  const roomIssues = useOfficeStore((s) => (room ? (s.connection.board?.issues[room]?.length ?? 0) : 0));
  const home = serviceFloors?.length ? defaultFloor(serviceFloors) : null;

  // ponytail: one floor on screen; other companies' sessions stay in the sidebar list
  useEffect(() => {
    if (home && floor !== home) setFilters({ floor: home, room: null });
  }, [home, floor, setFilters]);

  if (!room || floor !== home) return null;

  return (
    <nav aria-label={t('hive.plan.label')} className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center [&>*]:pointer-events-auto">
      <div className="flex items-center gap-2 rounded-md border border-ink-700 bg-ink-950/85 px-2 py-1 text-xs backdrop-blur">
        <button type="button" onClick={() => setFilters({ room: null })} className="text-brand hover:underline">
          ← {t('hive.plan.back')}
        </button>
        <span className="text-ink-200">
          {t(`hive.squad.${room}`)} · {SQUAD_PERSONA[room]}
        </span>
        <button type="button" onClick={() => setBoardOpen(true)} className="text-ink-300 hover:text-ink-50 hover:underline">
          {t('hive.board.open', { count: roomIssues })}
        </button>
      </div>
    </nav>
  );
}
