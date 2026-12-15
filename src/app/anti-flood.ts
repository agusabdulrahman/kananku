import { existsSync, readFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../logger.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';
import {
  avaliar,
  type ConfigAntiFlood,
  type Decisao,
  deveBloquear,
  type EnvioRegistrado,
  type MensagemVista,
  mesclarConfig,
  parseLibera,
  recebidaRecente,
  type Regime,
} from './anti-flood-core.js';

export interface AntiFloodDeps {
  dataDir: string;
  selfJid(): string | null;
  sendText(jid: string, text: string): Promise<void>;
  /** Readable name of the chat, for the notice to the operator. */
  nomeDoChat?(jid: string): string | undefined;
}

interface Bloqueio {
  desde: number;
  slug?: string;
}

interface Estado {
  versao: 2;
  envios: EnvioRegistrado[];
  recusas: Record<string, number[]>;
  bloqueios: Record<string, Bloqueio>;
}

const HORA = 60 * 60_000;
/** What we keep for each chat for the conversation rules (quote, proportion). */
const MEMORIA_CHAT_MS = 6 * HORA;
const MEMORIA_CHAT_MAX = 600;

const normalizar = (jid: string): string => jid.replace(/:\d+(?=@)/, '').toLowerCase();

/**
 * Collector anti-flood: decides whether each send requested through the control API may
 * go out, stores what went out (the pacing survives a restart) and blocks
 * automation in a chat that insists after being refused, until the operator releases it.
 *
 * Files in DATA_DIR:
 * - `anti-flood.json` (optional): override of the limits (see CONFIG_PADRAO);
 * - `.anti-flood-estado.json`: recent sends, refusals and blocks;
 * - `.anti-flood.jsonl`: record of each refusal, for audit.
 */
export class AntiFlood {
  readonly cfg: ConfigAntiFlood;
  private estado: Estado;
  private readonly chats = new Map<string, MensagemVista[]>();
  private gravando: Promise<void> = Promise.resolve();

  constructor(private readonly deps: AntiFloodDeps) {
    this.cfg = mesclarConfig(lerJson(join(deps.dataDir, 'anti-flood.json')));
    const salvo = lerJson(this.arquivoEstado()) as Partial<Estado> | null;
    this.estado = {
      versao: 2,
      envios: Array.isArray(salvo?.envios) ? salvo.envios : [],
      recusas:
        salvo?.versao === 2 && salvo.recusas && typeof salvo.recusas === 'object'
          ? salvo.recusas
          : {},
      bloqueios: salvo?.bloqueios && typeof salvo.bloqueios === 'object' ? salvo.bloqueios : {},
    };
    if (!this.cfg.ativo) logger.warn('🚦 Anti-flood DESLIGADO por anti-flood.json.');
  }

  private arquivoEstado(): string {
    return join(this.deps.dataDir, '.anti-flood-estado.json');
  }

  /** Feeds the conversation memory with each message of the flow (received or own). */
  observar(msg: {
    id: string;
    groupJid: string;
    fromMe: boolean;
    timestamp: Date;
    sender?: string;
  }): void {
    const jid = normalizar(msg.groupJid);
    const lista = this.chats.get(jid) ?? [];
    if (lista.some((m) => m.id === msg.id)) return;
    lista.push({
      id: msg.id,
      em: msg.timestamp.getTime(),
      fromMe: msg.fromMe,
      ...(msg.sender ? { de: msg.sender } : {}),
    });
    lista.sort((a, b) => a.em - b.em);
    const corte = Date.now() - MEMORIA_CHAT_MS;
    while (lista.length > MEMORIA_CHAT_MAX || (lista[0] && lista[0].em < corte)) lista.shift();
    this.chats.set(jid, lista);
  }

  /**
   * Evaluates a send and records refusals in the log. Insisting on quoting confirmed
   * history can block the chat and triggers a notice to the operator.
   * `ignorarTicket`: live ticket that this send will replace (does not count twice).
   */
  verificar(p: {
    jid: string;
    regime: Regime;
    citar?: string;
    slug?: string;
    texto?: string;
    ignorarTicket?: string;
  }): Decisao {
    const jid = normalizar(p.jid);
    const agora = Date.now();
    this.podar(agora);
    const envios = p.ignorarTicket
      ? this.estado.envios.filter((e) => e.ticket !== p.ignorarTicket)
      : this.estado.envios;
    const chat = this.chats.get(jid) ?? [];
    const pedido = { jid, regime: p.regime, agora, ...(p.citar ? { citar: p.citar } : {}) };
    const bloqueio = this.estado.bloqueios[jid];
    const ultima = chat.at(-1);
    const podeRetomar =
      !!bloqueio &&
      p.regime === 'automacao' &&
      this.cfg.bloqueio.expira_h > 0 &&
      recebidaRecente(ultima, agora) &&
      (ultima.em > bloqueio.desde || p.citar === ultima.id);
    const decisao = avaliar(this.cfg, pedido, {
      envios,
      chat,
      ...(bloqueio && !podeRetomar ? { bloqueadoDesde: bloqueio.desde } : {}),
    });
    if (decisao.ok) {
      if (podeRetomar) {
        this.liberar(jid);
        logger.info({ jid }, '🚦 Anti-flood: envio automático retomado após mensagem recente.');
      }
      return decisao;
    }

    logger.warn({ jid, regra: decisao.regra, regime: p.regime }, '🚦 Anti-flood recusou um envio.');
    void appendFile(
      join(this.deps.dataDir, '.anti-flood.jsonl'),
      `${JSON.stringify({
        em: new Date(agora).toISOString(),
        jid,
        ...(p.slug ? { slug: p.slug } : {}),
        regime: p.regime,
        regra: decisao.regra,
        limite: decisao.limite,
        atual: decisao.atual,
        ...(p.texto ? { texto: p.texto.slice(0, 280) } : {}),
      })}\n`,
    ).catch(() => {});

    const citada = p.citar ? chat.find((m) => m.id === p.citar) : undefined;
    if (
      p.regime === 'automacao' &&
      !bloqueio &&
      decisao.regra === 'citacao_antiga' &&
      citada &&
      agora - citada.em > this.cfg.grupo.citacaoIdadeMax_min * 60_000
    ) {
      const recusas = [...(this.estado.recusas[jid] ?? []), agora];
      this.estado.recusas[jid] = recusas;
      if (deveBloquear(this.cfg, recusas, agora)) {
        this.estado.bloqueios[jid] = { desde: agora, ...(p.slug ? { slug: p.slug } : {}) };
        delete this.estado.recusas[jid];
        void this.avisarBloqueio(jid, p.slug);
        this.gravar();
        return avaliar(this.cfg, pedido, { envios, chat, bloqueadoDesde: agora });
      }
      this.gravar();
    }
    return decisao;
  }

  /** Records a send that was accepted (counts toward the pacing from here on). */
  registrar(p: { jid: string; regime: Regime; citou: boolean; ticket?: string }): void {
    this.estado.envios.push({
      jid: normalizar(p.jid),
      em: Date.now(),
      regime: p.regime,
      citou: p.citou,
      ...(p.ticket ? { ticket: p.ticket } : {}),
    });
    this.gravar();
  }

  /** Returns the slot of a send where nothing actually went out (cancelled or replaced). */
  estornar(ticket: string): void {
    const antes = this.estado.envios.length;
    this.estado.envios = this.estado.envios.filter((e) => e.ticket !== ticket);
    if (this.estado.envios.length !== antes) this.gravar();
  }

  bloqueados(): Array<{ jid: string } & Bloqueio> {
    this.podar(Date.now());
    return Object.entries(this.estado.bloqueios).map(([jid, b]) => ({ jid, ...b }));
  }

  /** Releases a chat (by jid, slug or number) or "todos". Returns the ones released. */
  liberar(alvo: string): string[] {
    const a = alvo.trim().toLowerCase();
    const liberados: string[] = [];
    for (const [jid, b] of Object.entries(this.estado.bloqueios)) {
      const user = jid.split('@')[0] ?? '';
      if (
        a === 'todos' ||
        a === jid ||
        a === user ||
        a === b.slug?.toLowerCase() ||
        a === `dm-${user}`
      ) {
        delete this.estado.bloqueios[jid];
        delete this.estado.recusas[jid];
        liberados.push(b.slug ?? jid);
      }
    }
    if (liberados.length) this.gravar();
    return liberados;
  }

  /** Operator's "libera <chat>" command in the self-chat. Returns the reply sent. */
  async onMensagem(msg: {
    fromMe: boolean;
    isDirect: boolean;
    groupJid: string;
    text: string;
  }): Promise<string | null> {
    const self = this.deps.selfJid();
    if (!msg.fromMe || !msg.isDirect || !self || normalizar(msg.groupJid) !== normalizar(self))
      return null;
    const cmd = parseLibera(msg.text);
    if (!cmd) return null;
    const liberados = this.liberar(cmd.alvo);
    const ainda = this.bloqueados().map((b) => b.slug ?? b.jid);
    const resposta = liberados.length
      ? `anti-flood: automação liberada em ${liberados.join(', ')}.`
      : `anti-flood: nada bloqueado com "${cmd.alvo}".${ainda.length ? ` Bloqueados: ${ainda.join(', ')}.` : ''}`;
    await this.deps.sendText(self, resposta).catch(() => {});
    return resposta;
  }

  private async avisarBloqueio(jid: string, slug?: string): Promise<void> {
    const self = this.deps.selfJid();
    if (!self) return;
    const nome = this.deps.nomeDoChat?.(jid) ?? slug ?? jid;
    const chave = slug ?? jid.split('@')[0];
    await this.deps
      .sendText(
        self,
        `⛔ anti-flood: envios automáticos para "${nome}" bloqueados depois de ` +
          `${this.cfg.bloqueio.recusas} tentativas de citar mensagens antigas em ${this.cfg.bloqueio.janela_min} min. ` +
          `O registro está em .anti-flood.jsonl. Para liberar, responda aqui: libera ${chave}`,
      )
      .catch((err) => logger.warn({ err }, 'anti-flood: falha ao avisar o operador'));
  }

  private podar(agora: number): void {
    const janela = Math.max(HORA, this.cfg.bloqueio.janela_min * 60_000);
    this.estado.envios = this.estado.envios.filter((e) => agora - e.em < janela);
    for (const [jid, ts] of Object.entries(this.estado.recusas)) {
      const vivas = ts.filter((t) => agora - t < janela);
      if (vivas.length) this.estado.recusas[jid] = vivas;
      else delete this.estado.recusas[jid];
    }
    const expira = this.cfg.bloqueio.expira_h * HORA;
    if (expira > 0) {
      let expirou = false;
      for (const [jid, b] of Object.entries(this.estado.bloqueios)) {
        if (agora - b.desde < expira) continue;
        delete this.estado.bloqueios[jid];
        delete this.estado.recusas[jid];
        logger.info({ jid, slug: b.slug }, '🚦 Anti-flood: bloqueio expirou.');
        expirou = true;
      }
      if (expirou) this.gravar();
    }
  }

  private gravar(): void {
    const copia = structuredClone(this.estado);
    this.gravando = this.gravando
      .then(() => writeJsonAtomicNode(this.arquivoEstado(), copia))
      .catch((err) => logger.warn({ err }, 'anti-flood: falha ao gravar estado'));
  }

  /** Waits for the last write (tests and shutdown). */
  async flush(): Promise<void> {
    await this.gravando;
  }
}

function lerJson(path: string): unknown {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    logger.warn({ err, path }, 'anti-flood: arquivo ilegível, usando o padrão');
    return null;
  }
}
