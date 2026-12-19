/** List of every squad's Linear issues, grouped by squad, opened from the board on the wall. */
import { useEffect } from 'react';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { SQUAD_PERSONA, boardBySquad } from './floors.ts';

export function BoardPanel() {
  const t = useT();
  const open = useOfficeStore((s) => s.boardOpen);
  const board = useOfficeStore((s) => s.connection.board);
  const setBoardOpen = useOfficeStore((s) => s.setBoardOpen);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBoardOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setBoardOpen]);

  if (!open) return null;
  const groups = boardBySquad(board);
  const total = groups.reduce((n, g) => n + g.issues.length, 0);
  const notice = board?.status === 'no-key' ? t('hive.board.noKey') : board?.status === 'error' ? t('hive.board.error') : null;
  return (
    <section
      aria-label={t('hive.board.label')}
      className="absolute top-28 right-4 z-30 flex max-h-[70%] w-96 max-w-[calc(100%-2rem)] flex-col rounded-lg border border-ink-700 bg-ink-950/95 backdrop-blur"
    >
      <header className="flex items-center justify-between border-b border-ink-700 px-3 py-2">
        <span className="text-sm font-semibold text-ink-50">
          {t('hive.board.label')} <span className="font-mono text-xs text-ink-400">{total}</span>
        </span>
        <button type="button" onClick={() => setBoardOpen(false)} className="text-xs text-ink-300 hover:text-ink-50">
          {t('hive.board.close')}
        </button>
      </header>
      {notice && <p className="border-b border-ink-700 px-3 py-2 text-xs text-state-waiting">{notice}</p>}
      {groups.length === 0 ? (
        board?.status === 'no-key' ? null : <p className="px-3 py-3 text-xs text-ink-400">{t('hive.board.empty')}</p>
      ) : (
        <div className="overflow-auto px-3 py-2">
          {groups.map((g) => (
            <section key={g.squad} className="py-1">
              <h3 className="text-[11px] font-semibold tracking-wide text-ink-300 uppercase">
                {t(`hive.squad.${g.squad}`)} · {SQUAD_PERSONA[g.squad]}
              </h3>
              <ul>
                {g.issues.map((i) => (
                  <li key={i.id} className="py-1 text-xs">
                    <a href={i.url} target="_blank" rel="noreferrer" className="group flex gap-2 text-ink-200 hover:text-ink-50">
                      <span className="shrink-0 font-mono text-ink-400">{i.id}</span>
                      <span className="min-w-0 flex-1 group-hover:underline">{i.title}</span>
                      <span className="shrink-0 text-[10px] text-ink-500">{i.state}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
