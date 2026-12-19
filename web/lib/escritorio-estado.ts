import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { type CaixaEntrada, caixaDeEntrada } from './caixa-de-entrada';
import { type ClienteLinha, ordenarCards, primeiraLinha, rotuloTempo, tipoDoSlug } from './clientes';
import { cloudEnabled, cloudJson } from './cloud';
import { CONTRATO_PADRAO } from './contratos';
import type { Dashboard, LinhaDashboard } from './dashboard';
import { montarDashboardAtual } from './dashboard-atual';
import { type GroupSummary, listGroups } from './data';
import { writeJsonAtomic } from './json-store';
import { type LinksMap, readLinks } from './links';
import { safeDataPath } from './paths';
import type { PresenceView } from './presence';
import type { SlaBand } from './sla';
import { readTriage, type TriageState } from './triage';

let envLoaded = false;

/**
 * Loads `WAC_CLOUD_*` variables from the monorepo root `.env` in case `next dev`
 * was started from inside `web/` without inheriting them.
 */
export function ensureRootCloudEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  if (process.env.WAC_CLOUD_URL) return;

  const candidates = [
    resolve(/* turbopackIgnore: true */ process.cwd(), '..', '.env'),
    resolve(/* turbopackIgnore: true */ process.cwd(), '.env'),
  ];

  for (const envPath of candidates) {
    if (!existsSync(envPath)) continue;
    try {
      const content = readFileSync(envPath, 'utf8');
      for (const rawLine of content.split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key.startsWith('WAC_') && !process.env[key]) {
          process.env[key] = val;
        }
      }
      break;
    } catch {
      // ignores a read error
    }
  }
}

export interface ContatoCustomConfig {
  id?: string;
  nome: string;
  papel?: string;
  dmSlug?: string | null;
}

export interface ContatoProjetoEscritorio {
  id: string;
  nome: string;
  papel?: string;
  /** Main slug of the monitored DM, if any (e.g.: "dm-5511999999999") */
  dmSlug: string | null;
  /** All DM slugs associated with this person (e.g.: phone + LID) */
  dmSlugs: string[];
  aguardando: boolean;
  waitingMs: number;
  waitingLabel: string | null;
  band: SlaBand | null;
  ultimaPreview: string | null;
  ultimaTimestamp: string | null;
  atividadeLabel: string | null;
  mensagensDm: number;
  custom?: boolean;
}

export interface DmDisponivelEscritorio {
  slug: string;
  nome: string;
  ultimaTimestamp: string | null;
  atividadeLabel: string | null;
  mensagens: number;
}

export interface ClienteAssentosConfig {
  /** Slugs explicitly placed at a desk by the operator */
  fixados?: string[];
  /** Slugs explicitly removed from a desk ("not developing") by the operator */
  ocultos?: string[];
  /** Optional map slug -> preferred seatUid */
  assentosPorSlug?: Record<string, string>;
  /** Extra contacts and DMs manually linked by the operator by project slug */
  contatosExtrasPorProjeto?: Record<string, ContatoCustomConfig[]>;
}

export interface ClienteEscritorio extends ClienteLinha {
  /** Whether the project is in active development (should take a desk in the office) */
  emDesenvolvimento: boolean;
  /** Friendly project/client name coming from links.json */
  projetoNome: string | null;
  /** Name of the linked repository folder */
  repoNome: string | null;
  /** GitHub repository (owner/repo) if linked */
  github: string | null;
  /** Manually marked by the operator to take a desk */
  fixadoMesa: boolean;
  /** Manually marked by the operator as out of development (empty desk) */
  ocultoMesa: boolean;
  /** Group contacts and monitored individual DMs linked to the project */
  contatosVinculados: ContatoProjetoEscritorio[];
  /** Number of linked DMs awaiting a reply outside the group */
  dmsAguardando: number;
}

const ASSENTOS_FILE = () => safeDataPath('.escritorio-assentos.json');

export async function lerConfigAssentos(): Promise<ClienteAssentosConfig> {
  try {
    const raw = await readFile(ASSENTOS_FILE(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ClienteAssentosConfig) : {};
  } catch {
    return {};
  }
}

export async function salvarConfigAssentos(
  patch: Partial<ClienteAssentosConfig>,
): Promise<ClienteAssentosConfig> {
  const atual = await lerConfigAssentos();
  const proximo: ClienteAssentosConfig = {
    ...atual,
    ...patch,
    fixados: patch.fixados ?? atual.fixados ?? [],
    ocultos: patch.ocultos ?? atual.ocultos ?? [],
    assentosPorSlug: {
      ...(atual.assentosPorSlug ?? {}),
      ...(patch.assentosPorSlug ?? {}),
    },
    contatosExtrasPorProjeto:
      patch.contatosExtrasPorProjeto ?? atual.contatosExtrasPorProjeto ?? {},
  };
  await writeJsonAtomic(ASSENTOS_FILE(), proximo);
  estadoCache = null;
  return proximo;
}

interface ContatoDefinicaoBase {
  nome: string;
  papel?: string;
  dmSlugs?: string[];
}

/**
 * Office catalog, maintained by the operator in `DATA_DIR/.escritorio-catalogo.json`
 * (outside git, because it describes real clients and contacts):
 * - `ignorar`: internal groups, test groups or the team own DMs that never take a desk;
 * - `projetosExtras`: active projects that are not yet in links.json;
 * - `nomesCurtos`: display name at the desk;
 * - `contatosPorProjeto`: who takes part in each project and the DMs to watch.
 */
export interface CatalogoEscritorio {
  ignorar: string[];
  projetosExtras: Record<string, { cliente: string; repo: string }>;
  nomesCurtos: Record<string, string>;
  contatosPorProjeto: Record<string, ContatoDefinicaoBase[]>;
}

const CATALOGO_FILE = () => safeDataPath('.escritorio-catalogo.json');

export const CATALOGO_VAZIO: CatalogoEscritorio = {
  ignorar: ['teste'],
  projetosExtras: {},
  nomesCurtos: {},
  contatosPorProjeto: {},
};

export async function lerCatalogoEscritorio(): Promise<CatalogoEscritorio> {
  try {
    const bruto = JSON.parse(await readFile(CATALOGO_FILE(), 'utf8')) as Partial<CatalogoEscritorio>;
    return {
      ignorar: Array.isArray(bruto.ignorar) ? bruto.ignorar : CATALOGO_VAZIO.ignorar,
      projetosExtras: bruto.projetosExtras ?? {},
      nomesCurtos: bruto.nomesCurtos ?? {},
      contatosPorProjeto: bruto.contatosPorProjeto ?? {},
    };
  } catch {
    return CATALOGO_VAZIO;
  }
}

function contratoTerminadoPeloNome(nome: string): boolean {
  const m = nome.match(/TERMINA\s+EM\s+(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!m) return false;
  const [, dd, mm, yyyy] = m;
  const fimMs = Date.parse(`${yyyy}-${mm}-${dd}T23:59:59-03:00`);
  return !Number.isNaN(fimMs) && Date.now() > fimMs;
}

export interface EstadoEscritorioPayload {
  clientes: ClienteEscritorio[];
  presencas: Record<string, PresenceView>;
  autonomo: Record<string, boolean>;
  notas: Record<string, string>;
  assentos: ClienteAssentosConfig;
  dmsDisponiveis?: DmDisponivelEscritorio[];
  updatedAt: string;
}

const CACHE_FRESH_MS = 3_000;
const CACHE_STALE_MS = 60_000;

let estadoCache: { atualizadoEm: number; payload: EstadoEscritorioPayload } | null = null;
let refreshInFlight: Promise<EstadoEscritorioPayload> | null = null;

function resolverContatosDoProjeto(
  slug: string,
  repoNome: string | null,
  links: LinksMap,
  caixaBySlug: Map<string, CaixaEntrada['itens'][number]>,
  summaryBySlug: Map<string, GroupSummary>,
  assentos: ClienteAssentosConfig,
  agora: number,
  catalogo: CatalogoEscritorio,
): ContatoProjetoEscritorio[] {
  const baseDefs: Array<ContatoDefinicaoBase & { custom?: boolean }> = [
    ...(catalogo.contatosPorProjeto[slug] ?? []),
  ];

  // Attaches DMs linked to the same repo in links.json that are not yet in the list
  if (repoNome) {
    for (const [otherSlug, l] of Object.entries(links)) {
      if (!otherSlug.startsWith('dm-')) continue;
      const otherRepo = l.repoPath ? basename(l.repoPath) : null;
      if (otherRepo !== repoNome) continue;
      const jaTem = baseDefs.some((d) => (d.dmSlugs ?? []).includes(otherSlug));
      if (!jaTem) {
        const sum = summaryBySlug.get(otherSlug);
        baseDefs.push({
          nome: l.cliente || sum?.name || otherSlug,
          papel: 'Cliente',
          dmSlugs: [otherSlug],
        });
      }
    }
  }

  // Custom contacts/DMs added manually by the operator
  const extras = assentos.contatosExtrasPorProjeto?.[slug] ?? [];
  for (const ex of extras) {
    if (!ex.nome?.trim()) continue;
    baseDefs.push({
      nome: ex.nome.trim(),
      papel: ex.papel?.trim() || 'Contato',
      dmSlugs: ex.dmSlug ? [ex.dmSlug] : [],
      custom: true,
    });
  }

  const out: ContatoProjetoEscritorio[] = [];

  for (let i = 0; i < baseDefs.length; i++) {
    const def = baseDefs[i];
    const dmSlugs = Array.from(new Set((def.dmSlugs ?? []).filter(Boolean)));
    const dmSlugPrincipal = dmSlugs[0] ?? null;

    let ultimaTimestamp: string | null = null;
    let ultimaTimestampMs = 0;
    let ultimaPreview: string | null = null;
    let ultimaRespostaMinhaMs = 0;
    let mensagensDm = 0;

    for (const ds of dmSlugs) {
      const sum = summaryBySlug.get(ds);
      const cx = caixaBySlug.get(ds);
      mensagensDm += sum?.messageCount ?? 0;

      const ts = cx?.ultima?.quando ?? sum?.lastTimestamp ?? null;
      const prev = cx?.ultima?.previa ?? sum?.lastPreview ?? null;
      const tsMs = ts ? Date.parse(ts) : 0;

      if (prev && (prev.startsWith('You:') || prev.startsWith('Você:')) && tsMs > ultimaRespostaMinhaMs) {
        ultimaRespostaMinhaMs = tsMs;
      }

      if (tsMs > ultimaTimestampMs) {
        ultimaTimestampMs = tsMs;
        ultimaTimestamp = ts;
        ultimaPreview = prev;
      }
    }

    // Checks whether any DM of this contact is awaiting a reply (and was not answered in a more recent sibling slug)
    let aguardando = false;
    let waitingMs = 0;
    let waitingLabel: string | null = null;
    let band: SlaBand | null = null;

    for (const ds of dmSlugs) {
      const cx = caixaBySlug.get(ds);
      const esp = cx?.esperando;
      if (!esp) continue;
      const ultimaClienteMs = cx?.ultima?.quando
        ? Date.parse(cx.ultima.quando)
        : Date.parse(esp.desde);
      // If the operator already replied more recently in the person other DM slug (e.g.: phone vs LID), it is not pending
      if (ultimaRespostaMinhaMs > 0 && ultimaRespostaMinhaMs > ultimaClienteMs) {
        continue;
      }
      const wMs = Math.max(0, agora - Date.parse(esp.desde));
      if (!aguardando || wMs > waitingMs) {
        aguardando = true;
        waitingMs = wMs;
        waitingLabel = esp.ha;
        band = esp.faixa;
        if (esp.previa) {
          ultimaPreview = esp.previa;
        }
      }
    }

    out.push({
      id: `${slug}-c-${i}-${def.nome.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      nome: def.nome,
      papel: def.papel,
      dmSlug: dmSlugPrincipal,
      dmSlugs,
      aguardando,
      waitingMs,
      waitingLabel,
      band,
      ultimaPreview,
      ultimaTimestamp,
      atividadeLabel: rotuloTempo(ultimaTimestamp, agora),
      mensagensDm,
      custom: def.custom,
    });
  }

  return out;
}

function montarCardsEscritorio(
  links: LinksMap,
  dash: Dashboard,
  caixa: CaixaEntrada,
  groupsSummary: GroupSummary[],
  triage: TriageState,
  assentos: ClienteAssentosConfig,
  agora: number,
  catalogo: CatalogoEscritorio = CATALOGO_VAZIO,
): EstadoEscritorioPayload {
  const ignorar = new Set(catalogo.ignorar);
  const fixadosSet = new Set(assentos.fixados ?? []);
  const ocultosSet = new Set(assentos.ocultos ?? []);

  const dashBySlug = new Map<string, LinhaDashboard>(
    (dash.linhas ?? []).map((l) => [l.slug, l]),
  );
  const caixaBySlug = new Map((caixa.itens ?? []).map((i) => [i.grupo, i]));
  const summaryBySlug = new Map((groupsSummary ?? []).map((g) => [g.slug, g]));

  const allSlugs = new Set<string>([
    ...Object.keys(links),
    ...dashBySlug.keys(),
    ...summaryBySlug.keys(),
  ]);

  // Finds out which repositories already have an active main group
  const reposComGrupo = new Set<string>();
  for (const slug of allSlugs) {
    if (ignorar.has(slug)) continue;
    if (tipoDoSlug(slug) !== 'grupo') continue;
    const l = links[slug];
    const ex = catalogo.projetosExtras[slug];
    const r = l?.repoPath ? basename(l.repoPath) : (ex?.repo ?? null);
    if (r) reposComGrupo.add(r);
  }

  const cards: ClienteEscritorio[] = [];

  for (const slug of allSlugs) {
    if (ignorar.has(slug)) continue;

    const link = links[slug];
    const extra = catalogo.projetosExtras[slug];
    const dashLinha = dashBySlug.get(slug);
    const caixaItem = caixaBySlug.get(slug);
    const summary = summaryBySlug.get(slug);

    const tipo = tipoDoSlug(slug);
    const temVinculoProjeto = Boolean(link || extra);
    const repoNome = link?.repoPath ? basename(link.repoPath) : (extra?.repo ?? null);

    // DMs with no project link or DMs whose project already has a main group do not duplicate a desk
    if (tipo === 'dm' && !fixadosSet.has(slug)) {
      if (!temVinculoProjeto) continue;
      if (repoNome && reposComGrupo.has(repoNome)) continue;
    }

    const nomeOriginal =
      summary?.name ??
      dashLinha?.nome ??
      caixaItem?.nome ??
      link?.cliente ??
      extra?.cliente ??
      slug;

    const nomeExibicao = catalogo.nomesCurtos[slug] ?? nomeOriginal;
    const projetoNome = link?.cliente || extra?.cliente || null;

    const esperando = caixaItem?.esperando ?? null;
    const aguardando = esperando !== null;
    const waitingMs = esperando ? Math.max(0, agora - new Date(esperando.desde).getTime()) : 0;

    const msgs30d = dashLinha?.msgs30d ?? caixaItem?.do_cliente_desde ?? 0;
    const msgsCliente30d = dashLinha?.msgsCliente30d ?? caixaItem?.do_cliente_desde ?? 0;

    const ultimaTimestamp = caixaItem?.ultima?.quando ?? summary?.lastTimestamp ?? null;
    const ultimaPreview =
      esperando?.previa ?? caixaItem?.ultima?.previa ?? summary?.lastPreview ?? null;

    const fixadoMesa = fixadosSet.has(slug);
    const ocultoMesa = ocultosSet.has(slug);

    const contratoEncerrado =
      contratoTerminadoPeloNome(nomeOriginal) ||
      dashLinha?.contrato?.estado === 'encerrado' ||
      dashLinha?.contrato?.estado === 'pausado';

    const emDesenvolvimento = ocultoMesa
      ? false
      : fixadoMesa
        ? true
        : !contratoEncerrado &&
          temVinculoProjeto &&
          (msgs30d > 0 || msgsCliente30d > 0 || aguardando);

    if (!temVinculoProjeto && msgs30d === 0 && !aguardando && !fixadoMesa) {
      continue;
    }

    const atividadeBase = Math.max(0, msgsCliente30d);
    const atividade30d = new Array(30).fill(0).map((_, idx) =>
      idx >= 25 && atividadeBase > 0 ? Math.ceil(atividadeBase / 5) : 0,
    );

    const contatosVinculados = resolverContatosDoProjeto(
      slug,
      repoNome,
      links,
      caixaBySlug,
      summaryBySlug,
      assentos,
      agora,
      catalogo,
    );
    const dmsAguardando = contatosVinculados.filter((ct) => ct.aguardando && ct.dmSlug !== slug).length;

    cards.push({
      slug,
      nome: nomeExibicao,
      tipo,
      avatarPath: summary?.avatarPath ?? null,
      ultimaPreview,
      ultimaTimestamp,
      atividadeLabel: rotuloTempo(ultimaTimestamp, agora),
      mensagens: summary?.messageCount ?? msgs30d,
      nota: primeiraLinha(triage.notes?.[slug]),
      silenciado: Boolean(triage.muted?.[slug]),
      naoLidas: summary?.unread ?? 0,
      desatualizado: false,
      etiquetas: triage.etiquetas?.[slug] ?? (repoNome ? [repoNome] : []),
      aguardando,
      waitingMs,
      band: esperando?.faixa ?? null,
      waitingLabel: esperando?.ha ?? null,
      atividade30d,
      msgsCliente30d,
      contrato: dashLinha?.contrato ?? CONTRATO_PADRAO,
      limite: dashLinha?.contrato?.limiteMensagens ?? null,
      entregas30d: dashLinha?.features30d ?? 0,
      entregasTotal: dashLinha?.featuresTotal ?? 0,
      msgsPorEntrega: dashLinha?.msgsPorFeature30d ?? null,
      valorPorEntrega: dashLinha?.valorPorFeature ?? null,
      sinais: dashLinha?.sinais ?? [],
      equipe: [],
      emDesenvolvimento,
      projetoNome,
      repoNome,
      github: link?.github ?? null,
      fixadoMesa,
      ocultoMesa,
      contatosVinculados,
      dmsAguardando,
    });
  }

  const dmsDisponiveis: DmDisponivelEscritorio[] = (groupsSummary ?? [])
    .filter((g) => g.slug.startsWith('dm-') && !ignorar.has(g.slug))
    .sort((a, b) => (b.lastTimestamp ?? '').localeCompare(a.lastTimestamp ?? ''))
    .slice(0, 80)
    .map((g) => ({
      slug: g.slug,
      nome: g.name,
      ultimaTimestamp: g.lastTimestamp,
      atividadeLabel: rotuloTempo(g.lastTimestamp, agora),
      mensagens: g.messageCount,
    }));

  return {
    clientes: ordenarCards(cards),
    presencas: {},
    autonomo: triage.autonomo ?? {},
    notas: triage.notes ?? {},
    assentos,
    dmsDisponiveis,
    updatedAt: new Date(agora).toISOString(),
  };
}

async function computarEstadoEscritorio(): Promise<EstadoEscritorioPayload> {
  ensureRootCloudEnv();
  const agora = Date.now();
  const desde30d = new Date(agora - 30 * 24 * 60 * 60_000).toISOString();
  const [assentos, catalogo] = await Promise.all([lerConfigAssentos(), lerCatalogoEscritorio()]);

  if (cloudEnabled()) {
    try {
      const [linksResp, dash, caixa, groupsSummary, triage] = await Promise.all([
        cloudJson<{ links: LinksMap }>('/api/links'),
        cloudJson<Dashboard>('/api/dashboard'),
        cloudJson<CaixaEntrada>(`/api/caixa/entrada?todos=1&desde=${encodeURIComponent(desde30d)}`),
        cloudJson<Array<GroupSummary & { jid?: string | null }>>('/api/groups/summary'),
        cloudJson<TriageState>('/api/triage'),
      ]);
      const payload = montarCardsEscritorio(
        linksResp.links ?? {},
        dash,
        caixa,
        groupsSummary,
        triage,
        assentos,
        agora,
        catalogo,
      );
      estadoCache = { atualizadoEm: agora, payload };
      return payload;
    } catch {
      // fallback abaixo
    }
  }

  // Direct execution on the cloud server (Railway) or locally: uses the 60s dashboard cache + caixaDeEntrada
  const [links, dash, caixa, groupsSummary, triage] = await Promise.all([
    readLinks().catch(() => ({} as LinksMap)),
    montarDashboardAtual(),
    caixaDeEntrada({ todos: true, desde: desde30d }),
    listGroups(),
    readTriage(),
  ]);

  const payload = montarCardsEscritorio(
    links,
    dash,
    caixa,
    groupsSummary,
    triage,
    assentos,
    agora,
    catalogo,
  );
  estadoCache = { atualizadoEm: agora, payload };
  return payload;
}

export async function carregarEstadoEscritorio(
  forceFresh = false,
): Promise<EstadoEscritorioPayload> {
  const agora = Date.now();

  if (!forceFresh && estadoCache) {
    const idade = agora - estadoCache.atualizadoEm;
    if (idade < CACHE_FRESH_MS) {
      return estadoCache.payload;
    }
    if (idade < CACHE_STALE_MS) {
      if (!refreshInFlight) {
        refreshInFlight = computarEstadoEscritorio().finally(() => {
          refreshInFlight = null;
        });
      }
      return estadoCache.payload;
    }
  }

  if (forceFresh) {
    refreshInFlight = computarEstadoEscritorio().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  if (!refreshInFlight) {
    refreshInFlight = computarEstadoEscritorio().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/**
 * Immediately returns the cached state (0ms) or an empty initial state so that
 * SSR navigation to `/escritorio` is instantaneous while the loader scene loads.
 */
export function obterEstadoEscritorioImediato(): EstadoEscritorioPayload {
  if (estadoCache) {
    const idade = Date.now() - estadoCache.atualizadoEm;
    if (idade >= CACHE_FRESH_MS && !refreshInFlight) {
      refreshInFlight = computarEstadoEscritorio().finally(() => {
        refreshInFlight = null;
      });
    }
    return estadoCache.payload;
  }

  // Fires a background warm-up without blocking the page render
  if (!refreshInFlight) {
    refreshInFlight = computarEstadoEscritorio().finally(() => {
      refreshInFlight = null;
    });
  }

  return {
    clientes: [],
    presencas: {},
    autonomo: {},
    notas: {},
    assentos: {},
    updatedAt: new Date().toISOString(),
  };
}
