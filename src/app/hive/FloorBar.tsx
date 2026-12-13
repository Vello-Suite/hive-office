/**
 * Floor selector over the office: one tab per company floor (plus "outside the HIVE"),
 * each with its agent count and a pulsing badge while someone there waits for the user.
 * Inside a room of a hive floor it also shows the way back to the squad map.
 * Hidden when the service sends no floors (demo mode, or no companies in config.json).
 */
import { useEffect, useMemo } from 'react';
import { OUTSIDE_COMPANY } from '../../../shared/protocol.ts';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { cx } from '../ui.tsx';
import { defaultFloor, floorList, SQUAD_PERSONA, tally } from './floors.ts';

export function FloorBar() {
  const t = useT();
  const serviceFloors = useOfficeStore((s) => s.connection.floors);
  const agentsMap = useOfficeStore((s) => s.agents);
  const floor = useOfficeStore((s) => s.filters.floor ?? null);
  const room = useOfficeStore((s) => s.filters.room ?? null);
  const setFilters = useOfficeStore((s) => s.setFilters);
  const setBoardOpen = useOfficeStore((s) => s.setBoardOpen);
  const roomIssues = useOfficeStore((s) => (room ? (s.connection.board?.issues[room]?.length ?? 0) : 0));

  const agents = useMemo(() => Object.values(agentsMap), [agentsMap]);
  const floors = useMemo(() => (serviceFloors?.length ? floorList(serviceFloors, agents) : []), [serviceFloors, agents]);
  const current = floors.find((f) => f.name === floor);

  useEffect(() => {
    if (floors.length > 0 && !current) setFilters({ floor: defaultFloor(floors), room: null });
  }, [floors, current, setFilters]);

  if (floors.length === 0) return null;

  const go = (name: string) => {
    const s = useOfficeStore.getState();
    s.follow(null);
    s.select(null);
    setFilters({ floor: name, room: null });
  };

  return (
    <nav aria-label={t('hive.floor.label')} className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-col items-center gap-1.5 [&>*]:pointer-events-auto">
      <div className="flex flex-wrap justify-center gap-1 rounded-lg border border-ink-700 bg-ink-950/85 p-1 backdrop-blur">
        {floors.map((f) => {
          const n = tally(agents, (a) => a.company === f.name);
          const active = f.name === floor;
          return (
            <button
              key={f.name}
              type="button"
              aria-pressed={active}
              onClick={() => go(f.name)}
              className={cx(
                'relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs whitespace-nowrap transition-colors',
                active ? 'bg-ink-700 text-ink-50' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100',
              )}
            >
              {f.name === OUTSIDE_COMPANY ? t('hive.floor.outside') : f.name}
              <span className="font-mono text-[10px] text-ink-400">{n.agents}</span>
              {n.waiting > 0 && (
                <span
                  className="inline-flex min-w-4 animate-pulse items-center justify-center rounded-full bg-state-waiting px-1 font-mono text-[10px] font-semibold text-ink-950"
                  title={t('hive.floor.waiting', { count: n.waiting })}
                >
                  {n.waiting}
                  <span className="sr-only">{t('hive.floor.waiting', { count: n.waiting })}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {current?.hive && room && (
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
      )}
    </nav>
  );
}
