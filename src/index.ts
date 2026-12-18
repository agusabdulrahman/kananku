/*
 * Copyright 2026 Rodrigo Sumioshi
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { watch } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AntiFlood } from './app/anti-flood.js';
import { AutoResposta, autoEnvioLigado, pedirRespostaAoPainel } from './app/auto-resposta.js';
import { Collector } from './app/collector.js';
import { Despacho } from './app/despacho.js';
import { Despertador, enviarPelaTarefa } from './app/despertador.js';
import { githubIssues } from './app/github-issues.js';
import { Radar } from './app/radar.js';
import { gerarPeloPainel, Relatorio } from './app/relatorio.js';
import { Reconciler } from './app/reconciler.js';
import { buscarUpstream, versaoBaileysInstalada } from './app/upstream-fetch.js';
import { env } from './config/env.js';
import { GroupConfig } from './config/groups.js';
import { startControlServer } from './control/server.js';
import type { GroupInfo } from './core/message.js';
import { FilaEnvio } from './humano/fila.js';
import { logger } from './logger.js';
import { FileStore } from './storage/fileStore.js';
import { setGroupSlugOverrides } from './storage/paths.js';
import { PresenceStore } from './storage/presenceStore.js';
import { StatusStore } from './storage/statusStore.js';
import { BaileysGateway } from './whatsapp/gateway.js';

async function main(): Promise<void> {
  // --- Composition root: instantiates concrete adapters and injects them into the dependencies ---
  // Ensures the root folders exist before any store writes. On a new volume (1st
  // cloud deploy) DATA_DIR/AUTH_DIR do not exist yet, and the root sidecars
  // (.collector-status.json etc.) write straight to DATA_DIR without creating the folder;
  // without this the boot loops on ENOENT.
  await mkdir(env.DATA_DIR, { recursive: true });
  await mkdir(env.AUTH_DIR, { recursive: true });

  const groupConfig = new GroupConfig(env.GROUPS_CONFIG);
  await groupConfig.load();
  setGroupSlugOverrides(groupConfig.slugMap());

  const store = new FileStore(env.DATA_DIR);
  const status = new StatusStore(env.DATA_DIR);
  const presence = new PresenceStore(env.DATA_DIR);
  const collector = new Collector(store, groupConfig, presence);
  const gateway = new BaileysGateway(env.AUTH_DIR, env.DATA_DIR, env.PAIR_NUMBER);

  // Publishes the connection state (QR/open/close) for the panel to read.
  let conectado = false;
  gateway.onStatus((s) => {
    if (s.connection === 'open') conectado = true;
    else if (s.connection) conectado = false;
    status
      .setConnection(s.connection, s.qr)
      .catch((err) => logger.error({ err }, 'Falha ao gravar o status do coletor.'));
  });

  // Humanized delivery queue: tickets with human latency, resumed at boot.
  const fila = await FilaEnvio.carregar({
    dataDir: env.DATA_DIR,
    gateway,
    conectado: () => conectado,
  });
  fila.on('entrega', (t) => {
    if (t.estado === 'interrompido') {
      logger.warn(
        { ticket: t.id, jid: t.jid, motivo: t.motivo, enviados: t.enviados, total: t.total },
        '🛑 Entrega interrompida.',
      );
    }
  });

  // Reconciler: names + history gaps, on the panel interval.
  const reconciler = new Reconciler({
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    refreshGroups: () => gateway.refreshGroups(),
    lastActivityOf: (slug) => gateway.lastActivityOf(slug),
    fetchHistoryBefore: (jid, ancora) => gateway.fetchHistoryBefore(jid, ancora),
    watchedEntries: () => groupConfig.watchedEntries(),
    phoneOf: (userPart) => gateway.phoneOfContact(userPart),
    avatarUrl: (jid) => gateway.getAvatarUrl(jid),
    saveAvatarDm: (slug, url) => collector.saveAvatarDm(slug, url),
  });
  void reconciler.start();

  // No-reply radar: pending items + digest for the operator, following the reconciler pattern.
  const radar = new Radar({
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    selfJid: () => gateway.selfJid(),
    sendText: (jid, text) => gateway.sendText(jid, text),
    lastActivityOf: (slug) => gateway.lastActivityOf(slug),
    phoneOf: (userPart) => gateway.phoneOfContact(userPart),
    // Baileys upstream watcher: new commits on master / new npm version → self-chat.
    upstream: {
      versaoInstalada: versaoBaileysInstalada(),
      buscar: () => buscarUpstream(globalThis.fetch, { token: env.AGENTE_GITHUB_TOKEN ?? null }),
    },
  });
  void radar.start();

  // Dispatch: operator decision queue (digest in the self-chat + ok/não commands).
  const despacho = new Despacho({
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    selfJid: () => gateway.selfJid(),
    sendText: (jid, text) => gateway.sendText(jid, text),
    sendHumano: async (jid, texto, slug) => {
      await fila.enfileirar({ jid, slug, texto, origem: 'despacho' });
    },
    jidDoSlug: (slug) => {
      const dm = /^dm-(\d+)$/.exec(slug);
      if (dm?.[1]) return `${dm[1]}@s.whatsapp.net`;
      for (const [jid, s] of groupConfig.slugMap()) if (s === slug) return jid;
      return null;
    },
    github: env.AGENTE_GITHUB_TOKEN ? githubIssues(env.AGENTE_GITHUB_TOKEN) : null,
  });
  void despacho.start();

  // Daily AI report of monitored groups: asks the panel for the text, sends it to the recipients.
  // Uses PANEL_USER/PANEL_PASS when the panel has a login; without them the panel is open (local dev).
  const relatorio = new Relatorio({
    connected: () => conectado,
    groups: () => groupConfig.reportGroups(),
    markSent: (jid, day) => groupConfig.markReportSent(jid, day),
    generate: gerarPeloPainel({
      panelUrl: process.env.WAC_PANEL_URL?.trim() || 'http://127.0.0.1:3000',
      user: process.env.PANEL_USER,
      pass: process.env.PANEL_PASS,
    }),
    sendText: (jid, text) => gateway.sendText(jid, text),
    selfJid: () => gateway.selfJid(),
  });
  relatorio.start();

  // AI auto-send: a DM, or a group message that tags/quotes the account, in a chat with Auto-send on
  // (the `autonomo` flag + copilot) makes the panel write and send the reply. Same panel credentials.
  const autoResposta = new AutoResposta({
    connected: () => conectado,
    enabled: autoEnvioLigado(env.DATA_DIR),
    selfJids: () => gateway.selfJids(),
    call: pedirRespostaAoPainel({
      panelUrl: process.env.WAC_PANEL_URL?.trim() || 'http://127.0.0.1:3000',
      user: process.env.PANEL_USER,
      pass: process.env.PANEL_PASS,
    }),
    notify: async (text) => {
      const self = gateway.selfJid();
      if (self) await gateway.sendText(self, text);
    },
  });
  autoResposta.start();

  // When the group list arrives, merge it into the file and guide the user.
  // EventEmitter ignores the listener's promise: any failure (e.g. full disk)
  // becomes an unhandled rejection and brings the process down on Node 22. We log here.
  gateway.onGroups(async (groups) => {
    try {
      await groupConfig.sync(groups);
      setGroupSlugOverrides(groupConfig.slugMap());
      const watched = groupConfig.watchedCount();
      await status.setWatchedCount(watched);
      if (watched === 0) {
        logger.warn(
          `Nenhum grupo monitorado. Use o painel (Configurações › Grupos) ou edite ` +
            `"${env.GROUPS_CONFIG}" marcando "watch": true (recarrego sozinho, sem reiniciar).`,
        );
      } else {
        logger.info({ watched }, '🎯 Grupos monitorados ativos.');
      }
      // Refreshes the photo (avatar.jpg) only for monitored groups, sequentially so as
      // not to hit the rate limit. Groups without a photo are silently ignored.
      void refreshAvatars(gateway, collector, groupConfig, groups);
    } catch (err) {
      logger.error({ err }, 'Falha ao processar a lista de grupos.');
    }
  });

  // Anti-flood: conversational pacing and common sense on every send through the control API.
  const antiFlood = new AntiFlood({
    dataDir: env.DATA_DIR,
    selfJid: () => gateway.selfJid(),
    sendText: (jid, text) => gateway.sendText(jid, text),
  });

  // Cloud on-call: triggers Claude's scheduled task when a client writes
  // in a chat with alerts on. Only enabled with the task and its token configured.
  const plantaoTarefa = process.env.WAC_PLANTAO_TAREFA?.trim();
  const plantaoToken = process.env.WAC_PLANTAO_TOKEN?.trim();
  const despertador =
    plantaoTarefa && plantaoToken
      ? new Despertador({
          dataDir: env.DATA_DIR,
          conta: process.env.WAC_PLANTAO_CONTA?.trim() || 'principal',
          enviar: enviarPelaTarefa({ tarefa: plantaoTarefa, token: plantaoToken }),
          selfJid: () => gateway.selfJid(),
          sendText: (jid, text) => gateway.sendText(jid, text),
        })
      : null;
  despertador?.start();

  // Each new message is delivered to the collector (safe fire-and-forget).
  gateway.onMessage((msg) => {
    antiFlood.observar(msg);
    void despertador?.onMensagem(msg);
    void antiFlood.onMensagem(msg);
    void collector.handle(msg);
    void despacho.onMensagem(msg);
    void autoResposta.onMensagem(msg);
    fila.aoMensagem(msg);
  });

  // Reactions (emoji) too.
  gateway.onReaction((reaction) => {
    void collector.handleReaction(reaction);
  });

  // Delivery/read receipts for my messages.
  gateway.onReceipt((receipt) => {
    void collector.handleReceipt(receipt);
  });

  // Presence (typing/online/last seen) — ephemeral state, volatile sidecar.
  gateway.onPresence((p) => {
    collector.handlePresence(p);
    fila.aoPresenca(p);
  });

  // Polls: definition (options) and decrypted votes.
  gateway.onPoll((poll) => {
    void collector.handlePoll(poll);
  });
  gateway.onPollVote((vote) => {
    void collector.handlePollVote(vote);
  });

  // Calls (offer/accept/reject/timeout) — system line in the timeline.
  gateway.onCall((call) => {
    void collector.handleCall(call);
  });

  // Edit/removal of a received message — sidecar applied at read time.
  gateway.onEdit((edit) => {
    void collector.handleEdit(edit);
  });
  gateway.onDelete((del) => {
    void collector.handleDelete(del);
  });

  watchGroupsConfig(env.GROUPS_CONFIG, groupConfig, status);
  startControlServer(
    gateway,
    env.CONTROL_PORT,
    [env.DATA_DIR, tmpdir()],
    reconciler,
    radar,
    fila,
    antiFlood,
  );
  registerShutdown(gateway, despacho, fila);

  logger.info('🚀 Coletor iniciando...');
  await gateway.start();
}

/**
 * Fetches and saves the photo (avatar.jpg) of each monitored group, in sequence and
 * with a short pause between requests to avoid WhatsApp rate limiting.
 */
async function refreshAvatars(
  gateway: BaileysGateway,
  collector: Collector,
  groupConfig: GroupConfig,
  groups: GroupInfo[],
): Promise<void> {
  for (const g of groups) {
    if (!groupConfig.isWatched(g.id)) continue;
    const url = await gateway.getAvatarUrl(g.id);
    await collector.saveAvatar(g.id, g.name, url);
    await delay(400);
  }
}

/** Reloads groups.config.json when the file changes (without restarting). */
function watchGroupsConfig(path: string, groupConfig: GroupConfig, status: StatusStore): void {
  const target = resolve(path);
  const dir = dirname(target);
  const file = basename(target);
  let timer: NodeJS.Timeout | null = null;

  try {
    watch(dir, { persistent: false }, (_event, changed) => {
      if (changed !== file) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        groupConfig
          .load()
          .then(async () => {
            setGroupSlugOverrides(groupConfig.slugMap());
            const watched = groupConfig.watchedCount();
            await status.setWatchedCount(watched);
            logger.info({ watched }, '♻️  groups.config.json recarregado.');
          })
          .catch((err) => logger.error({ err }, 'Falha ao recarregar groups.config.json.'));
      }, 250);
    });
  } catch (err) {
    logger.warn({ err }, 'Não foi possível observar groups.config.json (hot-reload off).');
  }
}

/** Clean shutdown on SIGINT/SIGTERM. */
function registerShutdown(gateway: BaileysGateway, despacho: Despacho, fila: FilaEnvio): void {
  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, '🛑 Encerrando...');
    despacho.stop();
    await fila.parar();
    await gateway.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Erro fatal na inicialização.');
  process.exit(1);
});
