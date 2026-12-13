/** List of the current room's Linear issues, opened from the TV board or the floor bar. */
import { useEffect } from 'react';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { SQUAD_PERSONA } from './floors.ts';

const NONE: never[] = [];

export function BoardPanel() {
  const t = useT();
  const open = useOfficeStore((s) => s.boardOpen);
  const room = useOfficeStore((s) => s.filters.room ?? null);
  const roomIssues = useOfficeStore((s) => (room ? s.connection.board?.issues[room] : undefined));
  const issues = roomIssues ?? NONE;
  const setBoardOpen = useOfficeStore((s) => s.setBoardOpen);

  useEffect(() => {
    if (!room) setBoardOpen(false);
  }, [room, setBoardOpen]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBoardOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setBoardOpen]);

  if (!open || !room) return null;
  return (
    <section
      aria-label={t('hive.board.label')}
      className="absolute top-28 right-4 z-30 flex max-h-[70%] w-96 max-w-[calc(100%-2rem)] flex-col rounded-lg border border-ink-700 bg-ink-950/95 backdrop-blur"
    >
      <header className="flex items-center justify-between border-b border-ink-700 px-3 py-2">
        <span className="text-sm font-semibold text-ink-50">
          {t(`hive.squad.${room}`)} · {SQUAD_PERSONA[room]} <span className="font-mono text-xs text-ink-400">{issues.length}</span>
        </span>
        <button type="button" onClick={() => setBoardOpen(false)} className="text-xs text-ink-300 hover:text-ink-50">
          {t('hive.board.close')}
        </button>
      </header>
      {issues.length === 0 ? (
        <p className="px-3 py-3 text-xs text-ink-400">{t('hive.board.empty')}</p>
      ) : (
        <ul className="overflow-auto px-3 py-2">
          {issues.map((i) => (
            <li key={i.id} className="py-1 text-xs">
              <a href={i.url} target="_blank" rel="noreferrer" className="group flex gap-2 text-ink-200 hover:text-ink-50">
                <span className="shrink-0 font-mono text-ink-400">{i.id}</span>
                <span className="min-w-0 flex-1 group-hover:underline">{i.title}</span>
                <span className="shrink-0 text-[10px] text-ink-500">{i.state}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
