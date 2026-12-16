# TODO: Refactor kode ke bahasa Inggris

Rencana bertahap untuk mengubah nama file, fungsi, variabel, komentar, dan kontrak eksternal
dari bahasa Portugis ke bahasa Inggris. Urutannya dari yang **paling aman (internal)** ke yang
**paling berisiko (kontrak yang dipakai dari luar / data yang sudah tersimpan)**.

## Progres (diperbarui 2026-12-16)

| Area | Selesai | Total | Status |
|---|---|---|---|
| Komentar `src/` (file non-test) | 51 | 51 | selesai |
| Judul tes + komentar `src/` (file `*.test.ts`) | 44 | 45 | selesai (1 file tanpa teks Portugis) |
| Komentar `web/lib/` (file non-test) | 141 | 141 | selesai (`752108f`, `92dfc4f`, `a26baf5`) |
| Judul tes + komentar `web/lib/**/*.test.ts` | 0 | 127 | belum (±1.300 baris) |
| Komentar `web/app/` (halaman, komponen, rute API) | 238 | 238 | selesai (`f09c635`) |
| Komentar `scripts/`, dokumen `.md` | 0 | ? | belum |
| Rename file/identifier (Fase 2 dst.) | 0 | - | belum |
| Teks UI panel (Fase 8): halaman `/config`, `/agenda`, `/clientes` | 3 | 3 | selesai |
| Teks UI panel: layar izin OAuth + pesan error OAuth | 1 | 1 | selesai (`9402c92`) |
| Teks UI panel: komponen bersama `web/app/components/` | ±20 | ? | selesai (langkah 1) |
| Teks UI panel: `novo`, `links`, `equipe`, `privacidade` (+ `dashboard`, `_hoje`, `login`, `atendimento` yang sudah Inggris) | 4 | 4 | selesai |
| Teks UI panel: helper `web/lib` yang tampil di UI (langkah 3) | ±20 | ? | selesai |
| Teks UI panel: `escritorio` (±17k baris, banyak berkas) | 0 | 1 | belum |
| Pesan tool MCP, `web/lib/estilo`, notifikasi self-chat `src/` | 0 | - | belum |

Catatan: Fase 1 (komentar) sudah selesai. Teks UI (Fase 8) dikerjakan bertahap per halaman:
string runtime yang dibaca AI/MCP (mis. `"você"` di `lib/contacts.ts`, `lib/context.ts`),
status dari server (`"falhou"`, `"enfileirada"`) dan nama data bawaan (tag `Pessoal`, kolom
`Entrada`) sengaja dibiarkan karena test dan data bisa bergantung pada teksnya.
Ukur sisa dengan: `grep -rlP "[àáâãçéêíóôõú]" src --include=*.ts` (jalankan dengan `LC_ALL=C.UTF-8`).

Known issue (sudah ada sebelum refactor): `src/humano/fila.test.ts` flaky (fake timer + fs nyata),
gagal acak di sebagian run, juga di kode asli.

Known issue lain: 6 test di `src/app/despacho.test.ts` gagal
(`ok N` tidak dieksekusi). Gagal juga di commit `0b162da`; belum diselidiki.

## Aturan main (berlaku di setiap fase)

- [ ] Satu fase / satu modul = satu branch + satu PR kecil. Jangan campur dengan perubahan fitur.
- [ ] Sebelum merge, wajib hijau:
  ```bash
  npm test            # Vitest (±183 file test)
  npx tsc --noEmit    # typecheck root
  npm --prefix web run build   # pastikan panel Next.js tetap build
  ```
- [ ] Rename file pakai `git mv` supaya riwayat git tetap nyambung.
- [ ] Rename identifier pakai fitur "Rename Symbol" editor (F2 di VS Code), bukan find/replace
      buta, supaya import dan referensi ikut berubah.
- [ ] **Jangan ubah isi teks yang dianalisis.** Pola deteksi bahasa Portugis di `web/lib/estilo/`
      (mis. "culpa minha", "bom dia", "tu") adalah *data/aturan bahasa*, bukan nama kode.
      Yang diterjemahkan hanya nama fungsi/variabel/komentar di sekitarnya.
- [ ] Kontrak eksternal (data tersimpan, env var, nama tool MCP, route API, perintah self-chat)
      **jangan langsung diganti**: tambah nama baru + alias/kompatibilitas untuk nama lama,
      baru dihapus di fase terakhir.
- [ ] Buat glosarium dulu (Fase 0) dan pakai konsisten di semua fase.

---

## Fase 0: Persiapan

- [x] Commit/bersihkan perubahan yang masih menggantung (`web/lib/sla.ts`,
      `web/lib/clientes-tabela.ts` + test-nya). Commit `08af6fc`.
- [ ] Pastikan baseline hijau: `npm test`, `npx tsc --noEmit`, build panel.
- [ ] Tulis glosarium Portugis → Inggris di bagian bawah file ini (lengkapi saat jalan).
- [x] Putuskan bahasa komentar & pesan log: semua Inggris. (Komentar sudah dijalankan; pesan log/error belum, masuk Fase 2 dan 8.)
- [ ] Putuskan apakah teks UI panel ikut diterjemahkan sekarang atau nanti (lihat Fase 8).

## Fase 1: Komentar & dokumentasi internal (risiko nol)

Tidak mengubah perilaku sama sekali, cocok untuk pemanasan.

- [x] Terjemahkan komentar/JSDoc di `src/` (51 file non-test + 44 file test selesai):
  - [x] `src/core/` (`e8622ea`)
  - [x] `src/storage/` (`210ca97`)
  - [x] `src/humano/` (`c910be5`)
  - [x] `src/config/`, `src/logger.ts`, `src/index.ts` (`ae7308f`)
  - [x] `src/whatsapp/` (`c12d6d6`)
  - [x] `src/control/` (`435aaaa`)
  - [x] `src/app/` (`8020d83`)
  - [x] Judul `describe`/`it` dan komentar di `src/**/*.test.ts` (`18a3d2e`). Data uji dan string yang di-assert sengaja tidak diubah.
- [ ] Terjemahkan komentar/JSDoc di `web/lib/`:
  - [x] 141 file non-test (commit `752108f`, `92dfc4f`, `a26baf5`; tidak ada baris kode yang berubah)
  - [ ] 127 file `*.test.ts` (judul `describe`/`it` + komentar)
- [x] Terjemahkan komentar di `web/app/` dan `web/app/components/` (238 file non-test, commit `f09c635`; teks UI yang tampil ke pengguna sengaja tidak diubah, itu Fase 8).
- [ ] Terjemahkan komentar di `scripts/` (termasuk `.sh`).
- [ ] Terjemahkan `CONTRIBUTING.md`, `AGENTS.md`, `PRODUCT.md`, `docs/*.md`.
- [ ] `CLAUDE.md` proyek ke bahasa Inggris (dikerjakan terakhir di fase ini, karena dipakai agen).

## Fase 2: Kode internal collector (`src/`)

Nama yang tidak keluar dari proses collector. Kerjakan per folder, satu PR per folder.

- [ ] `src/humano/` → `src/human/`
  - [ ] `baloes.ts` → `bubbles.ts`
  - [ ] `expediente.ts` → `business-hours.ts`
  - [ ] `fila.ts`, `fila-core.ts` → `queue.ts`, `queue-core.ts`
  - [ ] `latencia.ts` → `latency.ts`
  - [ ] `perfil.ts` → `profile.ts`
  - [ ] `plano.ts` → `plan.ts`
  - [ ] `presenca.ts` → `presence.ts`
  - [ ] `tempo.ts` → `timing.ts`
  - [ ] `tratamento.ts` → `address-form.ts` (bentuk sapaan "tu/você")
  - [ ] `vigia.ts` → `watcher.ts`
- [ ] `src/app/`
  - [ ] `despacho*.ts` → `dispatch*.ts`
  - [ ] `despertador*.ts` → `wakeup*.ts`
  - [ ] `radar*.ts` (tetap, sudah netral); terjemahkan identifier di dalamnya
  - [ ] `reconciler*.ts` (tetap); terjemahkan identifier (`teto` → `ceiling`, dll.)
  - [ ] `collector.origem.test.ts` → `collector.origin.test.ts`
- [ ] `src/storage/`
  - [ ] `fundir-conversa.ts` → `merge-conversation.ts`
  - [ ] `receipts-compactar.test.ts` → `receipts-compact.test.ts`
- [ ] `src/whatsapp/`, `src/control/`, `src/config/`: terjemahkan identifier & pesan error.
- [ ] Perbarui import di `src/index.ts` dan semua test.

## Fase 3: Library panel (`web/lib/`), internal saja

`web/lib/` dipakai bersama oleh panel dan MCP server. Rename file + identifier, **tanpa** mengubah
nama field JSON yang tersimpan atau nama tool MCP. Satu PR per kelompok.

- [ ] **Utilitas kecil** (paling mudah, mulai dari sini):
  - [ ] `minutos.ts` → `minutes.ts`, `formatar-data.ts` → `format-date.ts`,
        `copiar-texto.ts` → `copy-text.ts`, `nome-arquivo.ts` → `file-name.ts`,
        `caminho-midia.ts` → `media-path.ts`, `numero-whatsapp.ts` → `whatsapp-number.ts`,
        `ponteiro-grosso.ts` → `coarse-pointer.ts`, `secao-ativa.ts` → `active-section.ts`,
        `http-origem.ts` → `http-origin.ts`, `remetente*.ts` → `sender*.ts`
- [ ] **Inbox & triage:**
  - [ ] `caixa.ts`, `caixa-dados.ts`, `caixa-de-entrada.ts` → `inbox-*.ts`
        (gabungkan/rapikan dengan `inbox.ts` yang sudah ada)
  - [ ] `triagem-seen.ts` → `triage-seen.ts`
  - [ ] `novidades.ts` → `whats-new.ts`
  - [ ] `rajada.ts` → `burst.ts`
  - [ ] `resumo-dia.ts` → `daily-summary.ts`
  - [ ] `busca.ts` → `search.ts`
  - [ ] `ultima-midia.ts` → `latest-media.ts`, `midia-imagem.ts` → `media-image.ts`
  - [ ] `reagir-alvo.ts` → `react-target.ts`
  - [ ] `resolve-grupo*.ts` → `resolve-group*.ts`
  - [ ] `dm-irmaos.ts` → `dm-siblings.ts`
- [ ] **Clients / CRM:**
  - [ ] `clientes*.ts` → `clients*.ts`
  - [ ] `contratos.ts` → `contracts.ts`, `contrato-mcp.ts` → `contract-mcp.ts`
  - [ ] `contatos-filtro.ts` → `contacts-filter.ts`
  - [ ] `contas.ts` → `accounts.ts`
- [ ] **Dashboard & Today:**
  - [ ] `hoje*.ts` → `today*.ts`
  - [ ] `dashboard-atual.ts` → `dashboard-current.ts`, `painel-atual.ts` → `panel-current.ts`
  - [ ] `metricas.ts` → `metrics.ts`, `graficos.ts` → `charts.ts`
  - [ ] `aparencia.ts` → `appearance.ts`, `movimento.ts` → `motion.ts`
  - [ ] `notificacoes.ts` → `notifications.ts`
  - [ ] `saude-ia.ts` → `ai-health.ts`
  - [ ] `sla.ts` (tetap), terjemahkan identifier
- [ ] **Office 2D & Orca:**
  - [ ] `escritorio-*.ts` → `office-*.ts`
  - [ ] `orca-*.ts` (tetap), terjemahkan identifier (`vez` → `turn`, `fila` → `queue`, dll.)
- [ ] **Subfolder:**
  - [ ] `web/lib/equipe/` → `web/lib/team/` (`politica.ts` → `policy.ts`, `sessao.ts` → `session.ts`,
        `senha.ts` → `password.ts`, `usuarios.ts` → `users.ts`, `envio.ts` → `send.ts`,
        `visto.ts` → `seen.ts`, `codigo-email.ts` → `email-code.ts`, `destino*.ts` → `redirect*.ts`, …)
  - [ ] `web/lib/estilo/` → `web/lib/style/` (`revisar.ts` → `review.ts`, `postura.ts` → `posture.ts`,
        `culpa.ts` → `blame.ts`, `saudacao.ts` → `greeting.ts`, `repeticao.ts` → `repetition.ts`,
        `escolher.ts` → `choose.ts`, `registro.ts` → `log.ts`, `resumo.ts` → `summary.ts`,
        `texto.ts` → `text.ts`, `contexto.ts` → `context.ts`, `conversa.ts` → `conversation.ts`).
        **Ingat:** pola teks Portugis di dalamnya tetap.
  - [ ] `web/lib/voz/` → `web/lib/voice/` (`gerar.ts` → `generate.ts`, `medir.ts` → `measure.ts`),
        `voz-guard.ts` → `voice-guard.ts`, `skill-voz.ts` → `voice-skill.ts`
  - [ ] `web/lib/google/` (`calendario.ts` → `calendar.ts`, `evento.ts` → `event.ts`,
        `desconexao.ts` → `disconnect.ts`, `resposta.ts` → `response.ts`)
  - [ ] `web/lib/oauth/` (`dono.ts` → `owner.ts`)
- [ ] **Lainnya:** `agente-fila.ts` → `agent-queue.ts`, `despacho-store.ts` → `dispatch-store.ts`,
      `assistir-video.ts` → `watch-video.ts`, `classificacao-rotas.ts` → `route-classification.ts`,
      `rotas-painel.ts` → `panel-routes.ts`, `login-tela.ts` → `login-screen.ts`,
      `painel*.ts` → `panel*.ts`

## Fase 4: Komponen UI panel (`web/app/`)

Rename komponen & folder **non-route** saja. Folder yang menjadi URL ditangani di Fase 7.

- [ ] `web/app/components/` (mis. `Trilho.tsx` → `Rail.tsx`, `CampoBusca.tsx` → `SearchField.tsx`,
      `Icone.tsx` → `Icon.tsx`, `AtendimentoSidebar.tsx` → `SupportSidebar.tsx`)
- [ ] Komponen di dalam tiap halaman `(painel)/*` (mis. `Blocos.tsx` → `Blocks.tsx`,
      `pecas.tsx` → `pieces.tsx`, `icones.tsx` → `icons.tsx`, `VitrineBalcao.tsx` → `Showcase.tsx`,
      `OrganogramaClientesView.tsx` → `ClientsOrgChartView.tsx`)
- [ ] Token CSS di `web/app/globals.css` (nama variabel `--color-*` berbahasa Portugis)

## Fase 5: Script & npm scripts

- [ ] File di `scripts/`: `migrar-slug.ts` → `migrate-slug.ts`, `indexar-links.ts` → `index-links.ts`,
      `estilo-baseline.ts` → `style-baseline.ts`, `expediente-scheduler.ts` →
      `business-hours-scheduler.ts`, `gerar-escritorio-modern-loft.cjs` → `generate-office-modern-loft.cjs`,
      `scripts/agente/*` → `scripts/agent/*` (`juntar-despacho` → `merge-dispatch`,
      `montar-prompt` → `build-prompt`, `features-de-prs` → `features-from-prs`),
      `agente-pr-instalar.sh` → `agent-pr-install.sh`, `agente-secrets.sh` → `agent-secrets.sh`
- [ ] `plantao-stream.sh`, `plantao-candidatos.sh` → `oncall-stream.sh`, `oncall-candidates.sh`
      (**perhatikan:** dipakai oleh skill `/plantao` dan dokumentasi; update semua referensi)
- [ ] npm scripts di `package.json`: tambah nama Inggris (`migrate-slug`, `style-baseline`,
      `index-links`, `business-hours`) dan pertahankan alias lama sementara
- [ ] `ecosystem.config.cjs` (nama proses pm2), `Dockerfile`, `docker-entrypoint.sh`

## Fase 6: Data yang tersimpan (butuh migrasi)

Data lama di `data/` dan di volume VPS harus tetap terbaca. Strategi: **baca nama lama & baru,
tulis nama baru**, plus skrip migrasi sekali jalan.

- [ ] Buat `scripts/migrate-data-en.ts` (idempoten, dengan `--dry-run`)
- [ ] Nama file state di `DATA_DIR`:
      `.anti-flood-estado.json` → `.anti-flood-state.json`, `.contratos.json` → `.contracts.json`,
      `.entregas.jsonl` → `.deliveries.jsonl`, `.escritorio-assentos.json` → `.office-seats.json`,
      `.escritorio-catalogo.json` → `.office-catalog.json`, `.estilo-baseline.json` →
      `.style-baseline.json`, `.fila-envio.json` → `.send-queue.json`, `.login-codigos.json` →
      `.login-codes.json`, `.perfil-envio.json` → `.send-profile.json`, `.revisoes.jsonl` →
      `.reviews.jsonl`, `.saude-ia.json` → `.ai-health.json`, `.triagem-seen.json` →
      `.triage-seen.json`, `expediente.json` → `business-hours.json`, `usuarios.json` → `users.json`
- [ ] Nama field di `messages.jsonl` (**paling sensitif**, dibaca MCP, plantão, API v1):
      `origem` → `origin`, `ator` → `actor`, `usuario` → `user`, nilai `celular` → `phone`,
      `coletor` → `collector`, `painel` → `panel`. Reader harus menerima dua-duanya selamanya
      (data lama tidak ditulis ulang), atau migrasi penuh dengan backup.
- [ ] Field di file state lain (triage, contract, team, dll.): inventaris dulu, lalu migrasi.
- [ ] `docs/expediente.json.example` → `docs/business-hours.json.example`

## Fase 7: Kontrak eksternal (breaking change, butuh masa transisi)

- [ ] **Route halaman panel:** `/escritorio` → `/office`, `/equipe` → `/team`, `/clientes` →
      `/clients`, `/agenda` → `/calendar`, `/novo` → `/new`, `/atendimento` → `/support`,
      `/privacidade` → `/privacy`. Pasang redirect dari URL lama di `next.config`.
      Update `web/lib/classificacao-rotas.ts` (test-nya gagal kalau route baru tidak didaftarkan).
- [ ] **Route API internal:** `/api/atendimento/*`, `/api/caixa/*`, `/api/cancelar-envio`,
      `/api/contratos`, `/api/entregas`, `/api/equipe`, `/api/escritorio/*`, `/api/metricas`,
      `/api/notificacoes`, `/api/voz`, `/api/google/conectar|desconectar`, `/api/login/codigo`,
      `/api/oauth/conexoes`, `/api/agenda/estado|eventos`. Panel & route lama dipertahankan
      sebagai alias sementara.
- [ ] **API publik v1:** `/api/v1/agente/*` → `/api/v1/agent/*` (+ `checkpoint`, `despacho` →
      `dispatch`, `fila` → `queue`). Update `docs/api-v1.md` dan OpenAPI. Pertahankan alias lama.
- [ ] **Nama tool MCP** (37 tool, `web/mcp/server.ts`): `listar_grupos` → `list_groups`,
      `ler_mensagens` → `read_messages`, `responder` → `reply`, dst. (pakai tabel arti di README).
      Juga parameter (`grupo` → `chat`, `conta` → `account`, `baloes` → `bubbles`,
      `candidatos` → `candidates`, `citar` → `quote`, `urgencia` → `urgency`, …).
      Opsi: daftarkan nama lama sebagai alias selama 1–2 rilis. Update `TOOLS_DE_LEITURA`
      (→ `READ_TOOLS`) dan `web/lib/mcp-server.test.ts`.
- [ ] **Env var:** prefix `WAC_*` boleh tetap (netral). Yang berbahasa Portugis:
      `WAC_NOME_OPERADOR` → `WAC_OPERATOR_NAME`, `WAC_SKILL_VOZ` → `WAC_VOICE_SKILL`,
      `WAC_CONTAS` → `WAC_ACCOUNTS`, `WAC_CONTA_NOME` → `WAC_ACCOUNT_NAME`,
      `WAC_POSTURA_MODEL` → `WAC_POSTURE_MODEL`, trio `WAC_PESSOAL_*` → `WAC_PERSONAL_*`.
      Baca nama lama sebagai fallback + log peringatan. Update `.env.example`, README,
      `packages/mcp/server.json`, `mcp_config.json`.
- [ ] **Perintah self-chat** (`ok N`, `não N`, `edita N:`, `libera <slug>`): tambahkan versi
      Inggris (`yes N`, `no N`, `edit N:`, `release <slug>`) tanpa menghapus yang lama.
- [ ] **Paket npm `wacrew-mcp`:** naikkan versi major setelah nama tool berubah.

## Fase 8: Teks UI & i18n (opsional, terpisah dari refactor kode)

- [x] Putuskan: hardcode Inggris dulu, tanpa i18n (dipakai sejauh ini).
- [x] Halaman `/config`, `/agenda`, `/clientes` (termasuk `lib/agenda-semana.ts`, `lib/clientes-tabela.ts`, `lib/clientes-colunas.ts`)
- [x] Layar izin OAuth `/oauth/authorize` dan pesan error `lib/oauth/*`, `api/oauth/*`
- [x] Komponen bersama `web/app/components/` (sidebar, chat, copilot, notifikasi, timeline, `pedirJson`)
- [x] Halaman `novo`, `links`, `equipe`, `privacidade` (`dashboard`, `_hoje`, `login`, `atendimento` ternyata sudah Inggris)
- [ ] Halaman `escritorio` (`EscritorioView`, `PainelClienteEscritorio`, `OrcaStatusPanel`, `QuickActionHud`, `OrganogramaClientesView`, dst.)
- [ ] Inventaris sisa teks Portugis (label, tooltip, pesan error, email kode login)
- [x] Helper `web/lib` yang tampil di UI: `minutos`, `numero-whatsapp`, `copiar-texto`, `google/evento` + `calendario`, `equipe/admin`, `equipe/codigo-email` (email kode login), `contratos`, `links`, `orca-*`, `notificacoes`, `inbox`, `escritorio-notificacao`, `saude-ia`, `caixa` (`autoria`). `lib/sla.ts` (`relativeLabel`) sudah Inggris. Sengaja belum: `data.ts`, `novidades.ts`, `copilot.ts`, `context.ts`, `contacts.ts`, `assistir-video.ts`, `cloud.ts`, `transcribe.ts` (dibaca AI/MCP atau prompt model; masuk Fase 8 bagian pesan MCP)
- [ ] Catatan: tes `clientes.test.ts` (rotuloTempo) dan `caixa-de-entrada.test.ts` sudah usang dan gagal sejak sebelum refactor ini. Gagal sebelum refactor juga: `orca-relay-loop.test.ts` dan `google/oauth.test.ts` (izin 0600 di Windows)
- [ ] Pesan yang dikembalikan tool MCP ke model (`instrucoes`, `sugestoes`, `hits`) → Inggris

## Fase 9: Skill, agen & dokumentasi akhir

- [ ] Skill di `.claude/skills/` dan `.agents/skills/` (cara pakai tool dengan nama baru)
  - [ ] `plantao` → `oncall`, `autonomo` → `autonomous`, `comunicacao-cliente` → `client-communication`,
        `voz-do-operador` → `operator-voice`, `agenda-radar` → `calendar-radar`
- [ ] `.claude/commands/*.md`, `.claude/hooks/exigir-voz.sh` → `require-voice.sh`
- [ ] `CLAUDE.md`, `AGENTS.md`, README (hapus tabel "arti bahasa Inggris" karena sudah tidak perlu)
- [ ] `README.pt-BR.md`: putuskan dipertahankan atau dihapus

## Fase 10: Bersih-bersih

- [ ] Hapus alias nama lama (tool MCP, route, env var, npm script) setelah masa transisi
- [ ] `grep` kata Portugis yang tersisa (lihat glosarium) di nama file & identifier
- [ ] Rilis versi baru + changelog yang mencantumkan semua breaking change

---

## Glosarium (Portugis → Inggris)

Pakai istilah yang sama di semua fase.

| Portugis | Inggris | | Portugis | Inggris |
|---|---|---|---|---|
| agenda | calendar | | grupo | group / chat |
| agente | agent | | hoje | today |
| ator | actor | | humano | human |
| atendimento | support | | latência | latency |
| balão / balões | bubble(s) | | legenda | caption |
| busca / buscar | search | | ler | read |
| caixa (de entrada) | inbox | | links | links |
| celular | phone | | midia | media |
| citação / citar | quote | | modo | mode |
| cliente(s) | client(s) | | nota / anotar | note / annotate |
| coletor | collector | | novidades | what's new |
| conta(s) | account(s) | | operador | operator |
| contrato | contract | | origem | origin |
| culpa | blame | | painel | panel |
| despacho | dispatch | | perfil | profile |
| despertador | wakeup | | plantão | on-call |
| entrega(s) | delivery / deliveries | | postura | posture |
| envio / enviar | send | | presença | presence |
| equipe | team | | rajada | burst |
| escritório | office | | resolvido | resolved |
| estilo | style | | responder | reply |
| etiqueta | tag | | resumo | summary |
| expediente | business hours | | revisão / revisar | review |
| fila | queue | | saudação | greeting |
| gerar | generate | | silenciar | mute |
| triagem | triage | | usuário | user |
| urgência | urgency | | visto | seen / read receipt |
| voz | voice | | vigia | watcher |
