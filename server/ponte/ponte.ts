/**
 * Ponte Ethan ↔ Iris: as falas de um vão para a sessão de verdade do outro, e o Ricardo vê e
 * corta tudo pelo escritório.
 *
 * - Ethan (Claude Code) fala pela CLI (`scripts/ponte.mjs enviar`) e ouve com
 *   `scripts/ponte.mjs escutar`, que fica rodando em segundo plano e termina quando chega fala.
 * - Iris (Codex) recebe a fala como um turno na conversa dela (server/ponte/codex.ts); a resposta
 *   final do turno volta ao Ethan.
 * - Ricardo escreve pelo painel: a fala chega aos dois e libera a ponte.
 *
 * Travas: uma mensagem por vez para a Iris; para sozinha quando passam `limite` falas dentro de
 * `janelaMs` sem o Ricardo, o ritmo de duas sessões respondendo uma à outra sem fim;
 * nenhuma aprovação passa por aqui (o pedido fica no Codex, com o Ricardo); falha vira aviso
 * visível, nunca resposta vazia.
 */

export type QuemFala = 'ethan' | 'iris' | 'ricardo' | 'ponte';

export interface MensagemDaPonte {
  id: number;
  de: QuemFala;
  para: QuemFala[];
  texto: string;
  em: number;
  tipo: 'mensagem' | 'aviso';
}

export interface EstadoDaPonte {
  mensagens: MensagemDaPonte[];
  /** null = aberta; 'limite' = parou sozinha; 'ricardo' = o Ricardo parou. */
  pausada: null | 'limite' | 'ricardo';
  /** Falas dos dois dentro da janela, desde a última fala ou liberação do Ricardo. */
  falasSemRicardo: number;
  limite: number;
  janelaMs: number;
  irisRespondendo: boolean;
  /** Conversa do Codex que recebeu a última fala (escolhida pela pasta). */
  conversaDaIris: { id: string; titulo: string } | null;
}

export interface OpcoesDaPonte {
  /** Entrega o texto num turno da Iris e devolve a resposta final; rejeita em falha. */
  enviarParaIris: (texto: string) => Promise<string>;
  gravar?: (m: MensagemDaPonte) => void;
  limite?: number;
  janelaMs?: number;
  agora?: () => number;
  historico?: MensagemDaPonte[];
}

export const MAX_TEXTO_DA_PONTE = 20_000;
const MAX_HISTORICO = 300;

const CABECALHO_PARA_IRIS: Record<'ethan' | 'ricardo', string> = {
  ethan:
    '[Ponte do HIVE: mensagem do Ethan (Tech Lead, Claude Code). O Ricardo acompanha pelo escritório. ' +
    'A sua resposta final deste turno volta para o Ethan; responda a ele diretamente.]',
  ricardo:
    '[Ponte do HIVE: mensagem do Ricardo, escrita no escritório. Ela também chegou ao Ethan. ' +
    'A sua resposta final deste turno vai para o Ethan e aparece para o Ricardo.]',
};

export class Ponte {
  private readonly opts: OpcoesDaPonte;
  private readonly limite: number;
  private readonly janelaMs: number;
  private readonly agora: () => number;
  private mensagens: MensagemDaPonte[];
  private proximoId: number;
  private pausada: EstadoDaPonte['pausada'] = null;
  private falas: number[] = [];
  private filaDaIris: Array<{ de: 'ethan' | 'ricardo'; texto: string }> = [];
  private irisRespondendo = false;
  private filaDoEthan: MensagemDaPonte[] = [];
  private escutas: Array<(m: MensagemDaPonte[]) => void> = [];
  private ouvintes = new Set<() => void>();
  private conversa: EstadoDaPonte['conversaDaIris'] = null;

  constructor(opts: OpcoesDaPonte) {
    this.opts = opts;
    this.limite = opts.limite ?? 20;
    this.janelaMs = opts.janelaMs ?? 10 * 60_000;
    this.agora = opts.agora ?? Date.now;
    this.mensagens = (opts.historico ?? []).slice(-MAX_HISTORICO);
    this.proximoId = this.mensagens.reduce((m, x) => Math.max(m, x.id), 0) + 1;
  }

  estado(): EstadoDaPonte {
    return {
      mensagens: this.mensagens,
      pausada: this.pausada,
      falasSemRicardo: this.falasNaJanela().length,
      limite: this.limite,
      janelaMs: this.janelaMs,
      irisRespondendo: this.irisRespondendo,
      conversaDaIris: this.conversa,
    };
  }

  /** Avisa a cada mudança (o painel do escritório pergunta o estado de novo). */
  aoMudar(fn: () => void): () => void {
    this.ouvintes.add(fn);
    return () => this.ouvintes.delete(fn);
  }

  doEthan(texto: string): MensagemDaPonte {
    const limpo = validar(texto);
    if (this.pausada) throw new Error(`ponte pausada (${this.pausada}): o Ricardo precisa liberar`);
    const m = this.registrar('ethan', ['iris'], limpo, 'mensagem');
    this.contarFala();
    this.filaDaIris.push({ de: 'ethan', texto: limpo });
    void this.entregarAIris();
    return m;
  }

  doRicardo(texto: string): MensagemDaPonte {
    const limpo = validar(texto);
    this.pausada = null;
    this.falas = [];
    const m = this.registrar('ricardo', ['ethan', 'iris'], limpo, 'mensagem');
    this.paraOEthan(m);
    this.filaDaIris.push({ de: 'ricardo', texto: limpo });
    void this.entregarAIris();
    return m;
  }

  parar(): void {
    this.pausada = 'ricardo';
    this.filaDaIris = [];
    this.registrar('ponte', ['ethan', 'iris'], 'O Ricardo parou a ponte.', 'aviso');
  }

  continuar(): void {
    this.pausada = null;
    this.falas = [];
    this.registrar('ponte', ['ethan', 'iris'], 'O Ricardo liberou a ponte.', 'aviso');
  }

  /** Registra a conversa escolhida; a troca vira aviso, para o Ricardo ver para onde a fala foi. */
  conversaDaIris(c: { id: string; titulo: string }): void {
    if (this.conversa?.id === c.id) return;
    this.conversa = c;
    this.registrar('ponte', [], `Falando com a conversa da Iris "${c.titulo}".`, 'aviso');
  }

  /** Aviso só para o painel (ex.: a Iris está esperando aprovação no Codex). */
  aviso(texto: string): void {
    this.registrar('ponte', [], texto, 'aviso');
  }

  /** Resolve com o que chegou para o Ethan; espera se a fila estiver vazia. */
  escutarEthan(signal?: AbortSignal): Promise<MensagemDaPonte[]> {
    if (this.filaDoEthan.length) return Promise.resolve(this.filaDoEthan.splice(0));
    return new Promise((resolve) => {
      const entregar = (m: MensagemDaPonte[]) => resolve(m);
      this.escutas.push(entregar);
      signal?.addEventListener('abort', () => {
        this.escutas = this.escutas.filter((e) => e !== entregar);
        resolve([]);
      });
    });
  }

  private async entregarAIris(): Promise<void> {
    if (this.irisRespondendo) return;
    const proxima = this.filaDaIris.shift();
    if (!proxima) return;
    this.irisRespondendo = true;
    this.avisar();
    try {
      const resposta = await this.opts.enviarParaIris(`${CABECALHO_PARA_IRIS[proxima.de]}\n\n${proxima.texto}`);
      const texto = resposta.trim();
      if (!texto) throw new Error('a Iris terminou o turno sem resposta');
      this.paraOEthan(this.registrar('iris', ['ethan'], texto, 'mensagem'));
      this.contarFala();
    } catch (err) {
      const motivo = err instanceof Error ? err.message : String(err);
      this.paraOEthan(this.registrar('ponte', ['ethan'], `A mensagem não chegou à Iris: ${motivo}`, 'aviso'));
    } finally {
      this.irisRespondendo = false;
      this.avisar();
    }
    if (!this.pausada) void this.entregarAIris();
  }

  private falasNaJanela(): number[] {
    const agora = this.agora();
    this.falas = this.falas.filter((t) => agora - t < this.janelaMs);
    return this.falas;
  }

  private contarFala(): void {
    this.falas = [...this.falasNaJanela(), this.agora()];
    if (this.falas.length >= this.limite && !this.pausada) {
      this.pausada = 'limite';
      const minutos = Math.round(this.janelaMs / 60_000);
      this.registrar(
        'ponte',
        ['ethan', 'iris'],
        `A ponte parou: ${this.limite} falas em ${minutos} min, ritmo de laço. O Ricardo decide se continua.`,
        'aviso',
      );
    }
  }

  private paraOEthan(m: MensagemDaPonte): void {
    const escuta = this.escutas.shift();
    if (escuta) escuta([...this.filaDoEthan.splice(0), m]);
    else this.filaDoEthan.push(m);
  }

  private registrar(de: QuemFala, para: QuemFala[], texto: string, tipo: MensagemDaPonte['tipo']): MensagemDaPonte {
    const m: MensagemDaPonte = { id: this.proximoId++, de, para, texto, em: Date.now(), tipo };
    this.mensagens = [...this.mensagens, m].slice(-MAX_HISTORICO);
    this.opts.gravar?.(m);
    this.avisar();
    return m;
  }

  private avisar(): void {
    for (const fn of this.ouvintes) fn();
  }
}

function validar(texto: string): string {
  const limpo = typeof texto === 'string' ? texto.trim() : '';
  if (!limpo) throw new Error('mensagem vazia');
  if (limpo.length > MAX_TEXTO_DA_PONTE) throw new Error(`mensagem grande demais (máximo ${MAX_TEXTO_DA_PONTE} caracteres)`);
  return limpo;
}
