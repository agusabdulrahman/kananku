import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tratamentoErrado } from '../humano/tratamento.js';
import { logger } from '../logger.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';
import {
  type ArquivoDespacho,
  acharItem,
  type Comando,
  formatarDespacho,
  type ItemDespacho,
  parseComando,
  pendentes,
} from './despacho-core.js';
import type { GitHubIssues } from './github-issues.js';

export interface DespachoDeps {
  dataDir: string;
  connected(): boolean;
  selfJid(): string | null;
  sendText(jid: string, text: string): Promise<void>;
  /** Humanized send to the client's chat (same path as /send with human). */
  sendHumano(jid: string, texto: string, slug: string): Promise<void>;
  jidDoSlug(slug: string): string | null;
  github: GitHubIssues | null;
  intervaloMs?: number;
}

/** Dispatches from the last N days accept commands; the rest is history. */
const JANELA_COMANDOS_MS = 7 * 24 * 60 * 60_000;

const normalizar = (jid: string): string => jid.replace(/:\d+(?=@)/, '').toLowerCase();

/** Result of an execution: `texto` is the line for the operator, `ok` says whether it was
 * a valid execution (success or discard) — used to build the count of
 * `ok todos`. Only a real failure (❌) counts as not-ok. */
interface ResultadoExecucao {
  texto: string;
  ok: boolean;
}

/**
 * Operator decision queue: sends each new dispatch to the self-chat and executes
 * the commands the operator replies with there (`ok N`, `não N`, `edita N: texto`, `ok todos`).
 * Lives in the collector because it needs the session to send and the message flow
 * to listen. State is the file itself in `data/despacho/`.
 */
export class Despacho {
  private timer: ReturnType<typeof setTimeout> | null = null;

  /**
   * `tick()` and `onMensagem()` do read-modify-write on the same
   * files (the panel also writes, but that is another process — here it is
   * inside the SAME Despacho). Without serializing, the two compete for the same
   * atomic write (`writeJsonAtomicNode` uses a tmp name per
   * pid+timestamp — two writes in the same millisecond collide) and, worse,
   * each can overwrite the other with a stale in-memory copy
   * (e.g. onMensagem() writes its copy without the `enviadoEm` that a concurrent
   * tick() just wrote, erasing the send). The queue chains every
   * call on this promise: each `tick()`/`onMensagem()` only runs after the
   * previous one finished (success or error), never two at the same time.
   */
  private fila: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: DespachoDeps) {}

  private serializar<T>(fn: () => Promise<T>): Promise<T> {
    const resultado = this.fila.then(fn, fn);
    // Chains the NEXT step of the queue on this call, but without letting a
    // rejection block the following calls — the `.catch(() => {})` here is only
    // so the queue keeps moving; the real error still propagates in `resultado`,
    // which is what the caller receives and can handle/log.
    this.fila = resultado.catch(() => {});
    return resultado;
  }

  async start(): Promise<void> {
    await this.tick().catch((err) => logger.error({ err }, 'despacho: tick falhou'));
    this.agendar();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private agendar(): void {
    this.timer = setTimeout(() => {
      void this.tick()
        .catch((err) => logger.error({ err }, 'despacho: tick falhou'))
        .finally(() => this.agendar());
    }, this.deps.intervaloMs ?? 30_000);
    this.timer.unref?.();
  }

  private dir(): string {
    return join(this.deps.dataDir, 'despacho');
  }

  private async listar(): Promise<Array<{ nome: string; arquivo: ArquivoDespacho }>> {
    let nomes: string[];
    try {
      nomes = (await readdir(this.dir())).filter((n) => n.endsWith('.json')).sort();
    } catch {
      return [];
    }
    const out: Array<{ nome: string; arquivo: ArquivoDespacho }> = [];
    for (const nome of nomes) {
      try {
        const arquivo = JSON.parse(
          await readFile(join(this.dir(), nome), 'utf8'),
        ) as ArquivoDespacho;
        if (typeof arquivo.passada === 'string' && Array.isArray(arquivo.itens))
          out.push({ nome, arquivo });
      } catch {
        // file being written or corrupted: ignore this round
      }
    }
    return out;
  }

  private async gravar(nome: string, arquivo: ArquivoDespacho): Promise<void> {
    await writeJsonAtomicNode(join(this.dir(), nome), arquivo);
  }

  /** Sends the dispatches not yet sent to the operator's self-chat. */
  async tick(): Promise<{ enviados: number }> {
    return this.serializar(() => this.tickImpl());
  }

  private async tickImpl(): Promise<{ enviados: number }> {
    let enviados = 0;
    const self = this.deps.selfJid();
    if (!self || !this.deps.connected()) return { enviados };
    for (const { nome, arquivo } of await this.listar()) {
      if (arquivo.enviadoEm) continue;
      await this.deps.sendText(self, formatarDespacho(arquivo));
      arquivo.enviadoEm = new Date().toISOString();
      await this.gravar(nome, arquivo);
      enviados++;
      logger.info({ passada: arquivo.passada, itens: arquivo.itens.length }, 'despacho: enviado');
    }
    return { enviados };
  }

  /** Handles a message from the flow; only acts on an operator command in the self-chat. */
  async onMensagem(msg: {
    fromMe: boolean;
    isDirect: boolean;
    groupJid: string;
    text: string;
  }): Promise<string | null> {
    const self = this.deps.selfJid();
    if (!msg.fromMe || !msg.isDirect || !self || normalizar(msg.groupJid) !== normalizar(self))
      return null;
    const cmd = parseComando(msg.text ?? '');
    if (!cmd) return null;
    return this.serializar(() => this.onMensagemImpl(self, cmd));
  }

  private async onMensagemImpl(self: string, cmd: Comando): Promise<string> {
    const agora = Date.now();
    const recentes = (await this.listar()).filter(
      ({ arquivo }) => agora - Date.parse(arquivo.criadoEm) <= JANELA_COMANDOS_MS,
    );
    const arquivos = recentes.map((r) => r.arquivo);
    // Only writes back the file(s) whose item was actually touched in this
    // call — never all of `recentes`. The mutex serializes tick()/onMensagem()
    // AMONG THEMSELVES, but the panel (another process) may write to one of those
    // files between the `listar()` above and the write below; rewriting a
    // file that did not change in this call would risk overwriting that external
    // write with the stale copy we only read in passing.
    const tocados = new Set<string>();
    const marcarTocado = (arquivoAlvo: ArquivoDespacho): void => {
      const achado = recentes.find((r) => r.arquivo === arquivoAlvo);
      if (achado) tocados.add(achado.nome);
    };
    let resposta: string;

    if (cmd.tipo === 'edita') {
      const achado = acharItem(arquivos, cmd.n);
      if (achado) {
        marcarTocado(achado.arquivo);
        resposta = (await this.executar(achado.item, 'ok', cmd.texto)).texto;
      } else {
        resposta = `não achei o item ${cmd.n}.`;
      }
    } else if (cmd.alvo === 'todos') {
      const ultimo = recentes.at(-1);
      const alvos = ultimo ? pendentes(ultimo.arquivo) : [];
      if (alvos.length === 0) {
        resposta = 'nada pendente no último despacho.';
      } else {
        if (ultimo) marcarTocado(ultimo.arquivo);
        const resultados: ResultadoExecucao[] = [];
        for (const item of alvos) resultados.push(await this.executar(item, cmd.tipo));
        const executados = resultados.filter((r) => r.ok).length;
        const falhas = resultados.length - executados;
        const tally =
          falhas > 0
            ? `${executados} executado${executados === 1 ? '' : 's'}, ${falhas} falhou${falhas === 1 ? '' : 'ram'}:\n`
            : '';
        resposta = tally + resultados.map((r) => r.texto).join('\n');
      }
    } else {
      const achado = acharItem(arquivos, cmd.alvo);
      if (achado) {
        marcarTocado(achado.arquivo);
        resposta = (await this.executar(achado.item, cmd.tipo)).texto;
      } else {
        resposta = `não achei o item ${cmd.alvo}.`;
      }
    }

    for (const nome of tocados) {
      const achado = recentes.find((r) => r.nome === nome);
      if (achado) await this.gravar(achado.nome, achado.arquivo);
    }
    await this.deps.sendText(self, resposta);
    return resposta;
  }

  /** Executes an item and records the result on the object itself (written by the caller). */
  private async executar(
    item: ItemDespacho,
    decisao: 'ok' | 'nao',
    textoNovo?: string,
  ): Promise<ResultadoExecucao> {
    if (item.executadoEm) {
      return {
        texto: `${item.n} já foi resolvido (${item.resultado ?? 'sem detalhe'}).`,
        ok: true,
      };
    }
    const marcar = (resultado: string): ResultadoExecucao => {
      item.executadoEm = new Date().toISOString();
      item.resultado = resultado;
      return { texto: resultado, ok: true };
    };
    try {
      if (decisao === 'nao') {
        if (item.issue && this.deps.github) {
          await this.deps.github.comentar(
            item.issue.repo,
            item.issue.numero,
            'Descartada pelo operador no despacho.',
          );
          await this.deps.github.fechar(item.issue.repo, item.issue.numero);
        }
        return marcar(`🚫 ${item.n} descartado.`);
      }
      if (item.acao === 'enviar') {
        const texto = (textoNovo ?? item.texto ?? '').trim();
        if (!texto) return { texto: `${item.n} não tem texto pra enviar.`, ok: true };
        const errado = tratamentoErrado(texto);
        if (errado.length) {
          return {
            texto: `❌ ${item.n} não enviado: troque "${errado.join('", "')}" por você/vc e mande de novo.`,
            ok: false,
          };
        }
        const jid = this.deps.jidDoSlug(item.slug);
        if (!jid) return { texto: `❌ ${item.n}: não sei o jid do chat ${item.slug}.`, ok: false };
        if (textoNovo) item.texto = texto;
        await this.deps.sendHumano(jid, texto, item.slug);
        return marcar(`✅ ${item.n} enviada pra ${item.cliente}.`);
      }
      if (item.acao === 'label') {
        if (!item.issue || !item.label) {
          return { texto: `${item.n} não tem issue ou label pra aplicar.`, ok: true };
        }
        if (!this.deps.github) {
          return {
            texto: `❌ ${item.n}: sem token do GitHub no coletor (AGENTE_GITHUB_TOKEN).`,
            ok: false,
          };
        }
        await this.deps.github.adicionarLabel(item.issue.repo, item.issue.numero, item.label);
        return marcar(`✅ ${item.n} marcado com ${item.label} (#${item.issue.numero}).`);
      }
      return { texto: `${item.n} não tem ação pra executar.`, ok: true };
    } catch (err) {
      logger.error({ err, item: item.id }, 'despacho: falha ao executar');
      return {
        texto: `❌ ${item.n} falhou: ${err instanceof Error ? err.message : String(err)}`,
        ok: false,
      };
    }
  }
}
