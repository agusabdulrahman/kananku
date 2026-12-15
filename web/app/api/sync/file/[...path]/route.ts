import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { NextResponse } from 'next/server';
import { safeDataPath } from '@/lib/paths';

export const runtime = 'nodejs';

// Serves the gzipped .jsonl in the BODY (flagged by x-wac-gzip, not Content-Encoding):
// `tailscale serve` in userspace networking has low throughput and hangs with
// payloads >~1.5MB. JSON-lines compresses ~10x, keeping the body very small. The
// client (scripts/sync-pull) does the gunzip. A custom header keeps the proxy from touching it.
export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!path.length || !path[path.length - 1].endsWith('.jsonl')) {
    return NextResponse.json({ error: 'só .jsonl' }, { status: 400 });
  }
  let abs: string;
  try {
    abs = safeDataPath(...path);
  } catch {
    return NextResponse.json({ error: 'path inválido' }, { status: 400 });
  }
  try {
    const gz = gzipSync(await readFile(abs));
    return new NextResponse(gz, {
      headers: { 'content-type': 'application/octet-stream', 'x-wac-gzip': '1' },
    });
  } catch {
    return NextResponse.json({ error: 'não encontrado' }, { status: 404 });
  }
}
