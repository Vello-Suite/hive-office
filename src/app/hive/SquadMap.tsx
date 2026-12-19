/**
 * Squad map of a hive floor: the orchestrator's room in the middle, the ten squad rooms
 * around it. Each card lists who is in the room and lights up while someone there waits
 * for the user; clicking a card opens that room's 3D office.
 */
import { useMemo } from 'react';
import type { AgentSnapshot, BoardIssue, SquadId } from '../../../shared/protocol.ts';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { cx, StateDot } from '../ui.tsx';
import { MAP_ROWS, SQUAD_PERSONA, tally } from './floors.ts';

export function SquadMap({ floor }: { floor: string }) {
  const t = useT();
  const agentsMap = useOfficeStore((s) => s.agents);
  const agents = useMemo(() => Object.values(agentsMap).filter((a) => a.company === floor), [agentsMap, floor]);

  const board = useOfficeStore((s) => s.connection.board);
  const card = (squad: SquadId, wide = false) => (
    <RoomCard
      key={squad}
      squad={squad}
      wide={wide}
      agents={agents.filter((a) => a.squad === squad && a.state !== 'disconnected')}
      issues={board?.issues[squad] ?? []}
    />
  );
  const notice = board?.status === 'no-key' ? t('hive.board.noKey') : board?.status === 'error' ? t('hive.board.error') : null;

  return (
    <section aria-label={t('hive.plan.label')} className="absolute inset-0 z-10 overflow-auto bg-ink-950 px-4 pt-20 pb-6">
      {notice && <p className="mx-auto mb-3 max-w-6xl text-xs text-ink-400">{notice}</p>}
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-3 md:grid-cols-6">
        {MAP_ROWS[0].map((s) => card(s))}
        <div className="col-span-2 md:col-span-6 md:mx-auto md:w-2/5">{card('orchestrator', true)}</div>
        {MAP_ROWS[1].map((s) => card(s))}
      </div>
    </section>
  );
}

const BOARD_SHOWN = 4;

function RoomCard({ squad, agents, wide, issues }: { squad: SquadId; agents: AgentSnapshot[]; wide: boolean; issues: BoardIssue[] }) {
  const t = useT();
  const setFilters = useOfficeStore((s) => s.setFilters);
  const { waiting } = tally(agents, () => true);
  return (
    <div
      className={cx(
        'flex h-full min-h-32 w-full flex-col rounded-lg border bg-ink-900 transition-colors hover:border-ink-500',
        waiting > 0 ? 'animate-pulse border-state-waiting' : 'border-ink-700',
        wide && 'min-h-36 bg-ink-800',
      )}
    >
    <button type="button" onClick={() => setFilters({ room: squad })} className="flex flex-1 flex-col gap-2 p-3 text-left">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-ink-50">{t(`hive.squad.${squad}`)}</span>
        <span className="text-xs text-ink-400">{SQUAD_PERSONA[squad]}</span>
      </span>
      {agents.length === 0 ? (
        <span className="text-xs text-ink-500">{t('hive.room.empty')}</span>
      ) : (
        <ul className="flex flex-col gap-1">
          {agents.map((a) => (
            <li key={a.key} className="flex items-center gap-1.5 text-xs text-ink-200">
              <StateDot state={a.state} />
              <span className="truncate">{a.name}</span>
              {a.product && <span className="ml-auto font-mono text-[10px] text-ink-400 uppercase">{a.product}</span>}
            </li>
          ))}
        </ul>
      )}
      {waiting > 0 && <span className="mt-auto text-xs font-semibold text-state-waiting">{t('hive.floor.waiting', { count: waiting })}</span>}
    </button>
    {issues.length > 0 && (
      <ul aria-label={t('hive.board.label')} className="flex flex-col gap-0.5 border-t border-ink-700 px-3 py-2">
        {issues.slice(0, BOARD_SHOWN).map((i) => (
          <li key={i.id} className="truncate text-[11px] text-ink-300">
            <a href={i.url} target="_blank" rel="noreferrer" title={`${i.state} · ${i.title}`} className="hover:text-ink-50">
              <span className="font-mono text-ink-400">{i.id}</span> {i.title}
            </a>
          </li>
        ))}
        {issues.length > BOARD_SHOWN && <li className="text-[11px] text-ink-500">{t('hive.board.more', { count: issues.length - BOARD_SHOWN })}</li>}
      </ul>
    )}
    </div>
  );
}
