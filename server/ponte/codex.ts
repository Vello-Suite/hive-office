/**
 * Entrega uma fala da ponte num turno da conversa de verdade da Iris, pelo serviço de fundo do
 * Codex (`codex app-server` gerenciado), e devolve a resposta final do turno.
 *
 * O serviço escuta num socket local (~/.codex/app-server-control/app-server-control.sock) e fala
 * JSON-RPC em quadros de WebSocket (não em linhas). O terminal da Iris é cliente do mesmo serviço,
 * então o turno aparece ao vivo para quem olha o terminal dela.
 *
 * Travas:
 * - Nenhum pedido do servidor é respondido: aprovação de comando, de arquivo ou de conector fica
 *   com o Ricardo no Codex. A ponte só avisa que a Iris está esperando aprovação.
 * - Não troca sandbox nem política de aprovação da conversa: o turno roda com as regras que a
 *   conversa da Iris já tem.
 * - Tempo esgotado rejeita com motivo; o turno da Iris segue, só a resposta deixa de voltar.
 *
 * ponytail: o protocolo é experimental no Codex 0.179; se uma atualização mudar os nomes, a
 * entrega falha visível (aviso na ponte), nunca entrega pela metade.
 */
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

export interface OpcoesDoCodex {
  /** Conversa fixa (testes). Sem ela, a ponte escolhe pela pasta: ver `escolherConversa`. */
  threadId?: string;
  /** Pastas da Iris: a pasta exata e as de dentro; termina em "-" = qualquer pasta que comece assim. */
  pastas?: string[];
  aoEscolher?: (c: ConversaEscolhida) => void;
  socket?: string;
  timeoutMs?: number;
  aoPedirAprovacao?: (metodo: string) => void;
}

export interface ConversaEscolhida {
  id: string;
  titulo: string;
}

interface ConversaListada {
  id: string;
  cwd?: unknown;
  updatedAt?: unknown;
  name?: unknown;
  preview?: unknown;
}

/**
 * A conversa da Iris é a aberta (carregada no serviço do Codex) mais recente numa das pastas dela.
 * Nenhuma = null: a ponte avisa, nunca manda para uma conversa qualquer.
 */
export function escolherConversa(abertas: ConversaListada[], pastas: string[]): ConversaEscolhida | null {
  const daIris = (cwd: unknown) =>
    typeof cwd === 'string' &&
    pastas.some((p) => (p.endsWith('-') ? cwd.startsWith(p) : cwd === p || cwd.startsWith(`${p}/`)));
  const quando = (c: ConversaListada) => (typeof c.updatedAt === 'number' ? c.updatedAt : 0);
  const escolhida = abertas.filter((c) => daIris(c.cwd)).sort((a, b) => quando(b) - quando(a))[0];
  if (!escolhida) return null;
  const titulo = [escolhida.name, escolhida.preview].find((t) => typeof t === 'string' && t.trim());
  return { id: escolhida.id, titulo: typeof titulo === 'string' ? titulo.trim().slice(0, 80) : 'sem título' };
}

export const SOCKET_DO_CODEX = path.join(os.homedir(), '.codex', 'app-server-control', 'app-server-control.sock');
const TIMEOUT_PADRAO_MS = 30 * 60_000;

interface Parametros {
  turnId?: unknown;
  item?: { type?: unknown; text?: unknown; phase?: unknown };
  turn?: { id?: unknown; status?: unknown };
}
type Mensagem = { id?: number | string; method?: string; params?: Parametros; result?: unknown; error?: { message?: string } };

export function enviarParaCodex(texto: string, opts: OpcoesDoCodex): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws+unix://${opts.socket ?? SOCKET_DO_CODEX}:/`);
    let n = 0;
    const pendentes = new Map<number, { ok: (r: unknown) => void; falha: (e: Error) => void }>();
    let turnoId: string | null = null;
    // Por turno: a notificação pode chegar antes da resposta do turn/start com o id.
    const respostas = new Map<string, { final: string; ultima: string }>();
    const encerrados = new Map<string, string>();
    let acabou = false;
    const fecharTurno = (id: string, status: string) => {
      if (status !== 'completed') return terminar(new Error(`o turno da Iris terminou como "${status}"`));
      const r = respostas.get(id);
      terminar(null, r?.final || r?.ultima || '');
    };

    const terminar = (erro: Error | null, resposta?: string) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(relogio);
      ws.close();
      if (erro) reject(erro);
      else resolve(resposta ?? '');
    };
    const relogio = setTimeout(
      () => terminar(new Error(`a Iris não terminou o turno em ${Math.round((opts.timeoutMs ?? TIMEOUT_PADRAO_MS) / 60_000)} min`)),
      opts.timeoutMs ?? TIMEOUT_PADRAO_MS,
    );

    const pedir = (method: string, params: unknown) =>
      new Promise<unknown>((ok, falha) => {
        const id = ++n;
        pendentes.set(id, { ok, falha });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.on('error', (e) => terminar(new Error(`serviço do Codex fora do ar ou recusou a conexão: ${e.message}`)));
    ws.on('close', () => terminar(new Error('o serviço do Codex fechou a conexão antes do fim do turno')));
    ws.on('message', (bruto) => {
      let m: Mensagem;
      try {
        m = JSON.parse(bruto.toString());
      } catch {
        return terminar(new Error('o serviço do Codex mandou algo que não é JSON'));
      }
      if (m.id !== undefined && m.method) {
        // Pedido do servidor (aprovação, pergunta): não se responde aqui.
        opts.aoPedirAprovacao?.(m.method);
        return;
      }
      if (typeof m.id === 'number' && pendentes.has(m.id)) {
        const p = pendentes.get(m.id)!;
        pendentes.delete(m.id);
        if (m.error) p.falha(new Error(m.error.message ?? 'erro do Codex'));
        else p.ok(m.result);
        return;
      }
      if (m.method === 'item/completed' && m.params?.item?.type === 'agentMessage' && typeof m.params.item.text === 'string') {
        const id = String(m.params.turnId);
        const r = respostas.get(id) ?? { final: '', ultima: '' };
        const texto = m.params.item.text;
        if (m.params.item.phase === 'final_answer') r.final = texto;
        else r.ultima = texto;
        respostas.set(id, r);
        return;
      }
      if (m.method === 'turn/completed' && m.params?.turn?.id) {
        const id = String(m.params.turn.id);
        const status = String(m.params.turn.status);
        if (id === turnoId) return fecharTurno(id, status);
        encerrados.set(id, status);
      }
    });

    ws.on('open', async () => {
      try {
        await pedir('initialize', { clientInfo: { name: 'hive-ponte', version: '1' } });
        ws.send(JSON.stringify({ method: 'initialized' }));
        let threadId = opts.threadId;
        if (!threadId) {
          const carregadas = (await pedir('thread/loaded/list', {})) as { data?: unknown };
          const ids = Array.isArray(carregadas?.data) ? carregadas.data.filter((x): x is string => typeof x === 'string') : [];
          const lista = ids.length
            ? ((await pedir('thread/list', { includedThreadIds: ids.slice(0, 100), sortKey: 'updated_at', useStateDbOnly: true })) as { data?: unknown })
            : { data: [] };
          const conversa = escolherConversa(Array.isArray(lista?.data) ? (lista.data as ConversaListada[]) : [], opts.pastas ?? []);
          if (!conversa) return terminar(new Error('nenhuma conversa do Codex aberta numa pasta da Iris'));
          opts.aoEscolher?.(conversa);
          threadId = conversa.id;
        }
        await pedir('thread/resume', { threadId });
        const r = await pedir('turn/start', { threadId, input: [{ type: 'text', text: texto }] });
        const id = (r as { turn?: { id?: unknown } } | undefined)?.turn?.id;
        turnoId = typeof id === 'string' && id ? id : null;
        if (!turnoId) return terminar(new Error('o Codex aceitou o turno sem devolver o id dele'));
        const jaEncerrado = encerrados.get(turnoId);
        if (jaEncerrado) fecharTurno(turnoId, jaEncerrado);
      } catch (e) {
        terminar(e instanceof Error ? e : new Error(String(e)));
      }
    });
  });
}
