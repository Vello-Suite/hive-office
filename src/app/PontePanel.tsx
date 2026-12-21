/**
 * Painel da ponte Ethan ↔ Iris (server/ponte): o Ricardo vê a conversa ao vivo, escreve para os
 * dois e para ou libera a ponte. Só aparece quando o serviço tem a ponte ligada.
 *
 * ponytail: textos em português direto, sem i18n — recurso só do escritório da Vello. Pergunta o
 * estado a cada 2 s enquanto aberto; troca por mensagem no /ws se o atraso incomodar.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CHAT_TOKEN_HEADER } from '../../shared/chat.ts';
import { getChatInfo } from '../data/chat.ts';
import { IconClose } from './icons.tsx';
import { cx } from './ui.tsx';

interface Mensagem {
  id: number;
  de: 'ethan' | 'iris' | 'ricardo' | 'ponte';
  texto: string;
  em: number;
  tipo: 'mensagem' | 'aviso';
}
interface Estado {
  mensagens: Mensagem[];
  pausada: null | 'limite' | 'ricardo';
  falasSemRicardo: number;
  limite: number;
  janelaMs: number;
  irisRespondendo: boolean;
  conversaDaIris: { id: string; titulo: string } | null;
}

const NOME: Record<Mensagem['de'], string> = { ethan: 'Ethan', iris: 'Iris', ricardo: 'Você', ponte: 'Ponte' };

async function chamar(caminho: string, init?: RequestInit): Promise<Response> {
  const info = await getChatInfo();
  if (!info.enabled || !info.token) throw new Error('chat desligado no escritório');
  return fetch(`/api/ponte${caminho}`, {
    ...init,
    cache: 'no-store',
    headers: { 'content-type': 'application/json', [CHAT_TOKEN_HEADER]: info.token, ...(init?.headers ?? {}) },
  });
}

/** null = ainda não sabe; false = ponte desligada no serviço. */
export function usePonteDisponivel(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    chamar('').then(
      (r) => setOk(r.ok),
      () => setOk(false),
    );
  }, []);
  return ok;
}

export function PontePanel({ onClose }: { onClose: () => void }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState('');
  const lista = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      try {
        const r = await chamar('');
        if (!r.ok) throw new Error(`o escritório respondeu ${r.status}`);
        const e = (await r.json()) as Estado;
        if (vivo) {
          setEstado(e);
          setErro(null);
        }
      } catch (e) {
        if (vivo) setErro((e as Error).message);
      }
    };
    void ler();
    const timer = setInterval(ler, 2000);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, []);

  const total = estado?.mensagens.length ?? 0;
  useEffect(() => {
    if (lista.current) lista.current.scrollTop = lista.current.scrollHeight;
  }, [total]);

  const agir = async (caminho: string, corpo: object = {}) => {
    try {
      const r = await chamar(caminho, { method: 'POST', body: JSON.stringify(corpo) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { motivo?: string }).motivo ?? `recusado (${r.status})`);
      setErro(null);
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const texto = rascunho.trim();
    if (!texto) return;
    setRascunho('');
    void agir('/ricardo', { texto });
  };

  return (
    <aside
      aria-labelledby="ponte-titulo"
      className="absolute inset-y-0 right-0 z-40 flex w-[380px] max-w-full flex-col border-l border-ink-700 bg-ink-900 shadow-2xl shadow-black/60"
    >
      <header className="flex items-start gap-2 border-b border-ink-700 p-4">
        <div className="min-w-0 flex-1">
          <h2 id="ponte-titulo" className="text-base font-semibold text-ink-100">
            Ponte Ethan ↔ Iris
          </h2>
          <p className="mt-1 text-[11px] text-ink-300">
            {estado?.pausada === 'ricardo' && 'Parada por você.'}
            {estado?.pausada === 'limite' && `Parou sozinha: ${estado.limite} falas em ${Math.round(estado.janelaMs / 60_000)} min, ritmo de laço. Libere para continuar.`}
            {estado && !estado.pausada && `Aberta · ${estado.falasSemRicardo}/${estado.limite} falas nos últimos ${Math.round(estado.janelaMs / 60_000)} min`}
            {estado?.irisRespondendo && ' · Iris respondendo…'}
          </p>
          {estado?.conversaDaIris && (
            <p className="mt-0.5 truncate text-[11px] text-ink-400" title={estado.conversaDaIris.id}>
              Conversa da Iris: {estado.conversaDaIris.titulo}
            </p>
          )}
        </div>
        {estado?.pausada ? (
          <button type="button" onClick={() => agir('/continuar')} className="rounded-md bg-brand px-2.5 py-1.5 text-xs font-medium text-ink-950">
            Liberar
          </button>
        ) : (
          <button type="button" onClick={() => agir('/parar')} className="rounded-md bg-state-error px-2.5 py-1.5 text-xs font-medium text-ink-950">
            Parar
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Fechar a ponte" className="rounded p-1.5 text-ink-300 hover:text-ink-100">
          <IconClose size={16} />
        </button>
      </header>

      {erro && <p className="border-b border-ink-700 px-4 py-2 text-xs text-state-error">{erro}</p>}

      <div ref={lista} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {total === 0 && <p className="py-6 text-center text-sm text-ink-400">Nenhuma conversa ainda.</p>}
        {estado?.mensagens.map((m) => (
          <div key={m.id} className={cx('flex flex-col', m.de === 'ethan' ? 'items-end' : 'items-start')}>
            <span className="mb-0.5 text-[10px] tracking-wide text-ink-400 uppercase">
              {NOME[m.de]} · {new Date(m.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
            </span>
            <div
              className={cx(
                'max-w-[92%] rounded-2xl px-3 py-2 text-sm leading-snug break-words whitespace-pre-wrap',
                m.tipo === 'aviso' && 'border border-state-waiting/60 bg-ink-950 text-state-waiting',
                m.tipo !== 'aviso' && m.de === 'ethan' && 'bg-ink-700 text-ink-100',
                m.tipo !== 'aviso' && m.de === 'iris' && 'bg-ink-800 text-ink-100',
                m.tipo !== 'aviso' && m.de === 'ricardo' && 'bg-brand text-ink-950',
              )}
            >
              {m.texto}
            </div>
          </div>
        ))}
      </div>

      <form onSubmit={enviar} className="flex items-end gap-2 border-t border-ink-700 p-3">
        <textarea
          value={rascunho}
          onChange={(e) => setRascunho(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) enviar(e);
            e.stopPropagation();
          }}
          onKeyUp={(e) => e.stopPropagation()}
          rows={2}
          placeholder="Escrever para os dois…"
          aria-label="Escrever para o Ethan e a Iris"
          className="min-h-10 flex-1 resize-none rounded-md border border-ink-700 bg-ink-950 px-2.5 py-2 text-sm text-ink-100 placeholder:text-ink-400 focus:border-brand/70 focus:outline-none"
        />
        <button type="submit" disabled={!rascunho.trim()} className="rounded-md bg-brand px-3 py-2 text-sm font-medium text-ink-950 disabled:opacity-40">
          Enviar
        </button>
      </form>
    </aside>
  );
}
