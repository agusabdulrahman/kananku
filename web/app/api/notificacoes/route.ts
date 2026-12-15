import { NextResponse } from 'next/server';
import { listarNotificacoes } from '@/lib/notificacoes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/notificacoes
 * Initial list of recent notifications (received messages and AI delivery
 * queue activity in non-muted conversations).
 */
export async function GET() {
  const agoraMs = Date.now();
  const itens = await listarNotificacoes({ agoraMs });
  return NextResponse.json({
    itens,
    agora: new Date(agoraMs).toISOString(),
  });
}
