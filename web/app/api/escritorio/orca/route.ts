import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { corpoEhJson, origemDoProprioSite } from '@/lib/http-origem';
import {
  consumePendingAndSaveResults,
  enqueueRemoteOrcaCommand,
  enqueueVolatileOrcaCommand,
  executeLocalOrcaCommand,
  getOrcaBin,
  getOrcaSnapshot,
  isSecretOrcaAction,
  lerWatchAtivo,
  type OrcaCommandResult,
  type OrcaPendingCommand,
  type OrcaSnapshot,
  orcaSnapshotHealth,
  readLocalTerminalScreen,
  readRemoteQueue,
  saveSyncedOrcaSnapshot,
} from '@/lib/orca-bridge';
import { validarComandoOrca } from '@/lib/orca-comando';

export const runtime = 'nodejs';

// On the Mac the panel runs without login: only the screen itself may read the TUI or send a command.
const RECUSA_ORIGEM = () =>
  NextResponse.json({ error: 'Pedido de outro site recusado' }, { status: 403 });

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const slug = searchParams.get('slug');
    const terminalParam = searchParams.get('terminal');
    const wantScreen = searchParams.get('screen') === '1';
    const wantInfo = searchParams.get('info') === '1';
    const forceFresh = searchParams.get('fresh') === '1';

    if ((wantScreen || wantInfo) && !origemDoProprioSite(request.headers)) {
      return RECUSA_ORIGEM();
    }

    const snapshot = await getOrcaSnapshot(forceFresh);

    if (wantScreen && getOrcaBin()) {
      const targetHandle =
        terminalParam ||
        (slug ? snapshot.bySlug[slug]?.primaryTerminalHandle : null);

      if (targetHandle) {
        const screen = await readLocalTerminalScreen(targetHandle);
        if (screen && slug && snapshot.bySlug[slug]) {
          const proj = snapshot.bySlug[slug];
          for (const ag of proj.agents) {
            if (ag.terminalHandle === targetHandle || !ag.terminalHandle) {
              ag.screenTail = screen.tail;
              ag.draft = screen.draft;
            }
          }
        }
        return NextResponse.json({
          snapshot,
          screen: screen
            ? {
                terminalHandle: targetHandle,
                tail: screen.tail,
                draft: screen.draft,
                status: screen.status,
              }
            : null,
        });
      }
    }

    if (wantInfo) {
      const { ageMs, relayOk } = orcaSnapshotHealth(snapshot);
      return NextResponse.json({ snapshot, ageMs, relayOk });
    }

    return NextResponse.json({ snapshot });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Erro ao consultar Orca Bridge' },
      { status: 500 },
    );
  }
}

const VALID_ACTIONS = new Set<OrcaPendingCommand['acao']>([
  'enviar_prompt',
  'iniciar_agente',
  'interromper',
  'focar_orca',
  'enviar_teclas',
  'vincular_repo',
  'desvincular_repo',
  'parear_ambiente',
  'remover_ambiente',
]);

export async function POST(request: Request) {
  try {
    // Checked BEFORE reading the body: a form/text-plain from another site is not even parsed.
    if (!origemDoProprioSite(request.headers)) return RECUSA_ORIGEM();
    if (!corpoEhJson(request.headers)) {
      return NextResponse.json({ error: 'Corpo precisa ser application/json' }, { status: 415 });
    }

    const body = (await request.json()) as {
      acao?: string;
      slug?: string;
      terminalHandle?: string;
      worktreePath?: string;
      text?: string;
      agentType?: string;
      folder?: string;
      pairingCode?: string;
      name?: string;
      id?: string;
      data?: string;
      snapshot?: OrcaSnapshot;
      commandResults?: OrcaCommandResult[];
    };

    // Sync endpoint called by the relay running on the operator Mac
    if (body.acao === 'sync_push') {
      if (body.snapshot && typeof body.snapshot === 'object') {
        await saveSyncedOrcaSnapshot(body.snapshot);
      }
      const pendingCommands = await consumePendingAndSaveResults(body.commandResults);
      return NextResponse.json({
        ok: true,
        pendingCommands,
        watch: await lerWatchAtivo(),
      });
    }

    if (!body.acao || !VALID_ACTIONS.has(body.acao as OrcaPendingCommand['acao'])) {
      return NextResponse.json(
        { error: 'Ação inválida para Orca Bridge' },
        { status: 400 },
      );
    }

    const texto = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const cmd: OrcaPendingCommand = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      acao: body.acao as OrcaPendingCommand['acao'],
      slug: texto(body.slug),
      terminalHandle: texto(body.terminalHandle),
      worktreePath: texto(body.worktreePath),
      text: texto(body.text),
      agentType: texto(body.agentType),
      folder: texto(body.folder),
      pairingCode: texto(body.pairingCode),
      environmentId: texto(body.id) ?? texto(body.name),
      data: texto(body.data),
    };

    const invalido = validarComandoOrca(cmd);
    if (invalido) {
      return NextResponse.json({ error: invalido }, { status: 400 });
    }

    // 1. If the Orca CLI is available locally on this machine, executes immediately!
    if (getOrcaBin()) {
      const result = await executeLocalOrcaCommand(cmd);
      // Keys are frequent and the screen arrives through the stream: no snapshot so as not to delay the next batch.
      if (cmd.acao === 'enviar_teclas') {
        return NextResponse.json({ ok: result.ok, mode: 'local', result });
      }
      const snapshot = await getOrcaSnapshot(true);
      return NextResponse.json({
        ok: result.ok,
        mode: 'local',
        result,
        snapshot,
      });
    }

    // 2. Otherwise (we are running in the Railway cloud), queues for the Mac relay to execute!
    // The pairing code and typed keys stay only in memory; the rest goes to the queue file.
    if (isSecretOrcaAction(cmd.acao)) enqueueVolatileOrcaCommand(cmd);
    else await enqueueRemoteOrcaCommand(cmd);

    // Keys do not wait for a result: the relay executes in queue order and the screen comes back through the stream.
    if (cmd.acao === 'enviar_teclas') {
      return NextResponse.json({ ok: true, queued: true, mode: 'remote-queued', commandId: cmd.id });
    }

    // Waits up to 4.5s in case the Mac relay processes in near real time
    const deadline = Date.now() + 4500;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 450));
      const queue = await readRemoteQueue();
      const completed = queue.results[cmd.id];
      if (completed) {
        const snapshot = await getOrcaSnapshot(false);
        return NextResponse.json({
          ok: completed.ok,
          mode: 'remote-synced',
          result: completed,
          snapshot,
        });
      }
    }

    const snapshot = await getOrcaSnapshot(false);
    return NextResponse.json({
      ok: true,
      queued: true,
      mode: 'remote-queued',
      commandId: cmd.id,
      message: 'Comando enviado para a fila do Orca Remote (será executado em instantes no seu Mac).',
      snapshot,
    });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Falha ao processar comando no Orca Bridge' },
      { status: 500 },
    );
  }
}
