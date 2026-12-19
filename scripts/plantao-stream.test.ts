import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(__dirname, 'plantao-stream.sh');

type Pedido = { url: string; lastEventId: string | undefined };
type Responder = (req: IncomingMessage, res: ServerResponse, n: number) => void;

let server: Server;
let porta: number;
let stateDir: string;
let pedidos: Pedido[];
let responder: Responder;
const procs: ChildProcess[] = [];

function frame(id: string, obj: object): string {
  return `id: ${id}\ndata: ${JSON.stringify(obj)}\n\n`;
}

function rodar(args: string[]) {
  const p = spawn('sh', [SCRIPT, ...args], {
    env: {
      PATH: process.env.PATH ?? '',
      WAC_CLOUD_URL: `http://127.0.0.1:${porta}`,
      WAC_CLOUD_USER: 'u',
      WAC_CLOUD_PASS: 'p',
      PLANTAO_STATE_DIR: stateDir,
      PLANTAO_RETRY_S: '0',
    },
    detached: true,
  });
  procs.push(p);
  const out: string[] = [];
  const err: string[] = [];
  let resto = '';
  p.stdout.on('data', (b: Buffer) => {
    resto += b.toString();
    const partes = resto.split('\n');
    resto = partes.pop() ?? '';
    out.push(...partes);
  });
  p.stderr.on('data', (b: Buffer) => err.push(b.toString()));
  const saida = new Promise<number | null>((res) => p.on('exit', (code) => res(code)));
  return { p, out, err, saida };
}

async function espera(cond: () => boolean, ms = 5000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'plantao-'));
  pedidos = [];
  server = createServer((req, res) => {
    pedidos.push({ url: req.url ?? '', lastEventId: req.headers['last-event-id'] as string | undefined });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    responder(req, res, pedidos.length);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  porta = (server.address() as { port: number }).port;
});

afterEach(async () => {
  for (const p of procs.splice(0)) {
    try {
      process.kill(-(p.pid as number), 'SIGKILL');
    } catch {
      /* already dead */
    }
  }
  await new Promise<void>((r) => server.close(() => r()));
  await rm(stateDir, { recursive: true, force: true });
});

describe('plantao-stream.sh', { timeout: 15_000 }, () => {
  it('prints client and manual reply, silences the collector echo, names Meta AI', async () => {
    responder = (_req, res) => {
      res.write(frame('a=10', { slug: 'a', fromMe: false, senderName: 'Carlos', text: 'oi' }));
      res.write(frame('a=20', { slug: 'a', fromMe: true, origem: 'coletor', text: 'eco do mcp' }));
      res.write(frame('a=30', { slug: 'a', fromMe: true, origem: 'celular', text: 'respondi do celular' }));
      res.write(frame('a=35', { slug: 'a', fromMe: true, origem: 'coletor', ator: 'painel', usuario: 'ana', text: 'respondi pelo painel' }));
      res.write(frame('a=40', { slug: 'a', fromMe: true, origem: 'ia_meta', text: 'auto' }));
      res.write(frame('a=50', { slug: 'a', fromMe: true, text: 'coletor antigo sem origem' }));
      res.write(frame('a=60', { slug: 'a', fromMe: false, senderName: 'Carlos', type: 'image', text: '' }));
    };
    const { out } = rodar(['a']);
    await espera(() => out.length >= 5);
    expect(out).toEqual([
      'Carlos: oi',
      'Você (celular): respondi do celular',
      'Painel (ana): respondi pelo painel',
      'IA da Meta (sua conta): auto',
      'Carlos: [image]',
    ]);
    expect(pedidos[0]?.url).toBe('/api/events?slug=a&ocultar=coletor');
  });

  it('event: entrega — interrupted wakes up with reason and count; delivered stays silent', async () => {
    responder = (_req, res) => {
      res.write(
        `event: entrega\ndata: ${JSON.stringify({ slug: 'a', ticket: 'x', estado: 'entregue', enviados: 2, total: 2 })}\n\n`,
      );
      res.write(
        `event: entrega\ndata: ${JSON.stringify({ slug: 'a', ticket: 'y', estado: 'interrompido', motivo: 'mensagem_nova', enviados: 1, total: 3 })}\n\n`,
      );
      res.write(frame('a=10', { slug: 'a', fromMe: false, senderName: 'Carlos', text: 'depois' }));
    };
    const { out } = rodar(['a']);
    await espera(() => out.length >= 2);
    expect(out).toEqual([
      'Entrega interrompida (mensagem nova, 1/3 saiu) — releia o chat e responda de novo',
      'Carlos: depois',
    ]);
  });

  it('reconnects sending the last id in Last-Event-ID', async () => {
    responder = (_req, res, n) => {
      if (n === 1) {
        res.write(frame('a=77', { slug: 'a', fromMe: false, senderName: 'X', text: '1' }));
        setTimeout(() => res.end(), 50);
      }
    };
    rodar(['a']);
    await espera(() => pedidos.length >= 2);
    expect(pedidos[0]?.lastEventId).toBeUndefined();
    expect(pedidos[1]?.lastEventId).toBe('a=77');
  });

  it('several chats: one connection, [slug] prefix on the line', async () => {
    responder = (_req, res) => {
      res.write(frame('a=1;b=2', { slug: 'b', fromMe: false, senderName: 'Ana', text: 'oi' }));
    };
    const { out } = rodar(['a', 'b']);
    await espera(() => out.length >= 1);
    expect(out[0]).toBe('[b] Ana: oi');
    expect(pedidos[0]?.url).toBe('/api/events?slug=a,b&ocultar=coletor');
  });

  it('--alertar asks for the chats with alerts on', async () => {
    responder = () => {
      /* keeps open */
    };
    rodar(['--alertar']);
    await espera(() => pedidos.length >= 1);
    expect(pedidos[0]?.url).toBe('/api/events?alertar=1&ocultar=coletor');
  });

  it('a second instance of the same set exits with code 3', async () => {
    responder = () => {
      /* keeps open */
    };
    rodar(['a']);
    await espera(() => pedidos.length >= 1);
    const segunda = rodar(['a']);
    expect(await segunda.saida).toBe(3);
    expect(segunda.err.join('')).toContain('já ativo');
  });
});

describe('plantao-stream.sh — outro coletor (PLANTAO_CLOUD)', () => {
  it('PLANTAO_CLOUD=pessoal uses the WAC_PESSOAL_* trio and the lock gets the collector prefix', async () => {
    responder = (_req, res) => {
      res.write(frame('a=1', { slug: 'a', fromMe: false, senderName: 'Ana', text: 'oi' }));
    };
    const p = spawn('sh', [SCRIPT, 'a'], {
      env: {
        PATH: process.env.PATH ?? '',
        // trio principal aponta pro nada: se o script usar ele, o teste falha
        WAC_CLOUD_URL: 'http://127.0.0.1:9',
        WAC_CLOUD_USER: 'x',
        WAC_CLOUD_PASS: 'x',
        WAC_PESSOAL_URL: `http://127.0.0.1:${porta}`,
        WAC_PESSOAL_USER: 'u',
        WAC_PESSOAL_PASS: 'p',
        PLANTAO_CLOUD: 'pessoal',
        PLANTAO_STATE_DIR: stateDir,
        PLANTAO_RETRY_S: '0',
      },
      detached: true,
    });
    procs.push(p);
    const out: string[] = [];
    p.stdout.on('data', (b: Buffer) => out.push(...b.toString().split('\n').filter(Boolean)));
    await espera(() => out.length >= 1);
    expect(out[0]).toBe('Ana: oi');
    expect(pedidos[0]?.url).toBe('/api/events?slug=a&ocultar=coletor');
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(stateDir)).some((f) => f.startsWith('plantao-pessoal-'))).toBe(true);
  });
});

describe('plantao-stream.sh --uma-vez', { timeout: 15_000 }, () => {
  it('prints the first event and exits right away, with the connection still open', async () => {
    responder = (_req, res) => {
      res.write(frame('a=20', { slug: 'a', fromMe: true, origem: 'coletor', text: 'eco' }));
      res.write(frame('a=30', { slug: 'a', fromMe: false, senderName: 'Carlos', text: 'oi' }));
      res.write(frame('a=40', { slug: 'a', fromMe: false, senderName: 'Carlos', text: 'segunda' }));
      // does not close: the script has to exit on its own, without waiting for curl
    };
    const t0 = Date.now();
    const { out, saida } = rodar(['--uma-vez', 'a']);
    expect(await saida).toBe(0);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(out).toEqual(['Carlos: oi']);
  });

  it('the next run resumes from the printed event, and the lock is released', async () => {
    responder = (_req, res, n) => {
      if (n === 1) res.write(frame('a=30', { slug: 'a', fromMe: false, senderName: 'Carlos', text: 'oi' }));
      else res.write(frame('a=40', { slug: 'a', fromMe: false, senderName: 'Carlos', text: 'segunda' }));
    };
    const primeira = rodar(['--uma-vez', 'a']);
    expect(await primeira.saida).toBe(0);
    const segunda = rodar(['--uma-vez', 'a']);
    expect(await segunda.saida).toBe(0);
    expect(segunda.out).toEqual(['Carlos: segunda']);
    expect(pedidos[0]?.lastEventId).toBeUndefined();
    expect(pedidos[1]?.lastEventId).toBe('a=30');
  });

  it('without environment variables, reads the credentials from WAC_ENV_FILE', async () => {
    responder = (_req, res) => {
      res.write(frame('a=1', { slug: 'a', fromMe: false, senderName: 'Ana', text: 'oi' }));
    };
    const { writeFile } = await import('node:fs/promises');
    const arq = join(stateDir, 'env');
    await writeFile(arq, `WAC_CLOUD_URL=http://127.0.0.1:${porta}\nWAC_CLOUD_USER=u\nWAC_CLOUD_PASS=p\n`);
    const p = spawn('sh', [SCRIPT, '--uma-vez', 'a'], {
      env: { PATH: process.env.PATH ?? '', WAC_ENV_FILE: arq, PLANTAO_STATE_DIR: stateDir, PLANTAO_RETRY_S: '0' },
      detached: true,
    });
    procs.push(p);
    const out: string[] = [];
    p.stdout.on('data', (b: Buffer) => out.push(...b.toString().split('\n').filter(Boolean)));
    const codigo = await new Promise<number | null>((res) => p.on('exit', (c) => res(c)));
    expect(codigo).toBe(0);
    expect(out).toEqual(['Ana: oi']);
  });
});

describe('plantao-stream.sh --help', { timeout: 15_000 }, () => {
  it('--help prints the usage, exits with 0 and makes no requests to the server', async () => {
    responder = () => {
      /* must not connect */
    };
    const { p, out, err, saida } = rodar(['--help']);
    const fechou = new Promise<void>((r) => p.once('close', () => r()));
    expect(await saida).toBe(0);
    await fechou;
    const texto = out.join('\n');
    expect(texto).toContain('--uma-vez');
    expect(texto).toContain('--alertar');
    expect(err.join('')).toBe('');
    expect(pedidos).toHaveLength(0);
  });

  it('-h works without configured credentials (only PATH in the env)', async () => {
    const p = spawn('sh', [SCRIPT, '-h'], {
      env: { PATH: process.env.PATH ?? '' },
      detached: true,
    });
    procs.push(p);
    const out: string[] = [];
    const err: string[] = [];
    p.stdout.on('data', (b: Buffer) => out.push(b.toString()));
    p.stderr.on('data', (b: Buffer) => err.push(b.toString()));
    const codigo = await new Promise<number | null>((res) => p.on('close', (c) => res(c)));
    expect(codigo).toBe(0);
    expect(out.join('')).toContain('--uma-vez');
    expect(err.join('')).toBe('');
  });
});
