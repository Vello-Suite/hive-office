import { Html } from '@react-three/drei';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';

/** Longest tail of a reply shown in the balloon (the full text is in the chat panel). */
const MAX_CHARS = 220;

/**
 * Speech balloon over an agent while you talk to it ("E para conversar").
 * Shows the agent's latest reply as it streams in ("typing"), or animated dots while waiting.
 * Rendered inside the character's root group, so it follows the agent. From the isometric view
 * it sits above the name tag (`y`); in first person you stand close, so it sits beside the head
 * (`headY`), where it stays in view.
 */
export function ChatBubble({ agentKey, y, headY }: { agentKey: string; y: number; headY: number }) {
  const t = useT();
  const last = useOfficeStore((s) => {
    const list = s.chats[agentKey];
    return list && list.length ? list[list.length - 1] : undefined;
  });
  const viewingThisAgent = useOfficeStore((s) => s.viewMode === 'agentView' && s.viewAgentKey === agentKey);
  const close = useOfficeStore((s) => s.viewMode !== 'overview');
  if (!last || viewingThisAgent) return null;

  const agentMsg = last.role === 'agent';
  const text = agentMsg ? (last.error ? t(last.error) : last.text) : '';
  const shown = text.length > MAX_CHARS ? `…${text.slice(-MAX_CHARS)}` : text;
  const waiting = !agentMsg || (last.pending && !last.text);

  return (
    <group position={[0, close ? headY : y, 0]}>
      <Html zIndexRange={[45, 41]} pointerEvents="none">
        <div
          style={{ transform: close ? 'translate(48px, -100%)' : 'translate(-50%, -100%)' }}
          className={`pointer-events-none flex flex-col ${close ? 'items-start' : 'items-center pb-8'}`}
        >
          <div
            role="status"
            aria-live="polite"
            className={`w-max max-w-[260px] min-w-12 rounded-2xl border px-3 py-2 font-sans text-[12px] leading-snug whitespace-pre-wrap shadow-xl shadow-black/50 ${
              last.error ? 'border-state-error/60 bg-ink-900/95 text-state-error' : 'border-white/15 bg-white/95 text-ink-950'
            }`}
          >
            {waiting ? (
              <span className="inline-flex gap-1 py-1" aria-label={t('chat.typing')}>
                <span className="size-1.5 animate-bounce rounded-full bg-ink-500 [animation-delay:-0.3s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-ink-500 [animation-delay:-0.15s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-ink-500" />
              </span>
            ) : (
              <>
                {shown}
                {last.pending && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-ink-700 align-middle" />}
              </>
            )}
          </div>
          <span
            className={`${close ? 'ml-3' : ''} -mt-px size-0 border-x-8 border-t-8 border-x-transparent ${last.error ? 'border-t-ink-900/95' : 'border-t-white/95'}`}
            aria-hidden="true"
          />
        </div>
      </Html>
    </group>
  );
}
