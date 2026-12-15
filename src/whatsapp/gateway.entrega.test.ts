import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Passo } from '../humano/plano.js';
import { BaileysGateway } from './gateway.js';

type SockFake = {
  user: { id: string };
  enviadas: string[];
  quotes: unknown[];
  presencas: string[];
  lidas: number;
  /** Simulates a closed websocket: sendMessage throws 'Connection Closed' like Baileys, before sending. */
  fechado: boolean;
  tentativasFechado: number;
  sendMessage(
    jid: string,
    c: { text: string },
    o?: { quoted?: unknown },
  ): Promise<{
    key: { remoteJid: string; fromMe: true; id: string };
    message: { conversation: string };
    messageTimestamp: number;
  }>;
  sendPresenceUpdate(p: string): Promise<void>;
  readMessages(): Promise<void>;
};

function sockFake(): SockFake {
  return {
    user: { id: '5511888888888:2@s.whatsapp.net' },
    enviadas: [],
    quotes: [],
    presencas: [],
    lidas: 0,
    fechado: false,
    tentativasFechado: 0,
    async sendMessage(jid, c, o) {
      if (this.fechado) {
        this.tentativasFechado += 1;
        throw new Error('Connection Closed');
      }
      this.enviadas.push(c.text);
      this.quotes.push(o?.quoted);
      return {
        key: {
          remoteJid: jid,
          fromMe: true,
          id: `3EB0${String(this.enviadas.length).padStart(18, '0')}`,
        },
        message: { conversation: c.text },
        messageTimestamp: 1_700_000_000,
      };
    },
    async sendPresenceUpdate(p) {
      this.presencas.push(p);
    },
    async readMessages() {
      this.lidas += 1;
    },
  };
}

async function makeGateway() {
  const base = await mkdtemp(join(tmpdir(), 'wac-gw-entrega-'));
  await mkdir(join(base, 'auth'));
  await mkdir(join(base, 'data'));
  const gw = new BaileysGateway(join(base, 'auth'), join(base, 'data'));
  const sock = sockFake();
  (gw as unknown as { sock: unknown }).sock = sock;
  return { gw, sock };
}

/** Simulates Baileys reconnection: the gateway starts pointing at a new socket. */
function trocarSocket(gw: BaileysGateway): SockFake {
  const novo = sockFake();
  (gw as unknown as { sock: unknown }).sock = novo;
  return novo;
}

const JID = '5511999999999@s.whatsapp.net';
const plano: Passo[] = [
  { tipo: 'pausa', ms: 150 },
  { tipo: 'digitando', ms: 150 },
  { tipo: 'enviar', texto: 'primeiro' },
  { tipo: 'pausa', ms: 300 },
  { tipo: 'enviar', texto: 'segundo' },
];

describe('entregarHumano — cancelamento', () => {
  it('without abort plays the whole score', async () => {
    const { gw, sock } = await makeGateway();
    const r = await gw.entregarHumano(JID, plano);
    expect(r).toEqual({ enviados: 2, total: 2, cancelado: false });
    expect(sock.enviadas).toEqual(['primeiro', 'segundo']);
  });

  it('abort before the 1st bubble: nothing goes out, presence goes back to paused', async () => {
    const { gw, sock } = await makeGateway();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    const t0 = Date.now();
    const r = await gw.entregarHumano(JID, plano, ac.signal);
    expect(r).toEqual({ enviados: 0, total: 2, cancelado: true });
    expect(sock.enviadas).toEqual([]);
    expect(sock.presencas.at(-1)).toBe('paused');
    // did not wait the whole sleep: the sleep is abortable
    expect(Date.now() - t0).toBeLessThan(250);
  });

  it('abort between bubbles: stops at what already went out', async () => {
    const { gw, sock } = await makeGateway();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 400);
    const r = await gw.entregarHumano(JID, plano, ac.signal);
    expect(r).toEqual({ enviados: 1, total: 2, cancelado: true });
    expect(sock.enviadas).toEqual(['primeiro']);
  });

  it('signal already aborted before starting: sends nothing', async () => {
    const { gw, sock } = await makeGateway();
    const r = await gw.entregarHumano(JID, plano, AbortSignal.abort());
    expect(r.cancelado).toBe(true);
    expect(sock.enviadas).toEqual([]);
  });

  it('reconnection mid-delivery: the next bubble goes out through the new socket, not the old one', async () => {
    const { gw, sock } = await makeGateway();
    let novo: SockFake | undefined;
    // 1st bubble goes out in ~300 ms; the reconnection swaps the socket before the 2nd (~600 ms)
    setTimeout(() => {
      sock.fechado = true;
      novo = trocarSocket(gw);
    }, 400);
    const r = await gw.entregarHumano(JID, plano);
    expect(r).toEqual({ enviados: 2, total: 2, cancelado: false });
    expect(sock.enviadas).toEqual(['primeiro']);
    expect(novo?.enviadas).toEqual(['segundo']);
    expect(sock.tentativasFechado).toBe(0);
  });

  it('connection drops at the bubble time (Connection Closed) and comes back: waits for the new socket and sends the same bubble once', async () => {
    const { gw, sock } = await makeGateway();
    let novo: SockFake | undefined;
    setTimeout(() => {
      sock.fechado = true;
    }, 400);
    setTimeout(() => {
      novo = trocarSocket(gw);
    }, 900);
    const r = await gw.entregarHumano(JID, plano);
    expect(r).toEqual({ enviados: 2, total: 2, cancelado: false });
    expect(sock.enviadas).toEqual(['primeiro']);
    expect(sock.tentativasFechado).toBe(1);
    expect(novo?.enviadas).toEqual(['segundo']);
  });

  it('connection drops and does not return within the wait: fails saying how many bubbles went out', async () => {
    const { gw, sock } = await makeGateway();
    (gw as unknown as { esperaSocketMs: number }).esperaSocketMs = 300;
    setTimeout(() => {
      sock.fechado = true;
    }, 400);
    await expect(gw.entregarHumano(JID, plano)).rejects.toThrow(/balão 2\/2 \(1 enviado/);
    expect(sock.enviadas).toEqual(['primeiro']);
  });

  it('stores the content of what it sent to serve a WhatsApp resend request (getMessage)', async () => {
    const { gw } = await makeGateway();
    await gw.entregarHumano(JID, plano);
    const id1 = `3EB0${'1'.padStart(18, '0')}`;
    const id2 = `3EB0${'2'.padStart(18, '0')}`;
    expect(gw.mensagemEnviada({ id: id1 })).toEqual({ conversation: 'primeiro' });
    expect(gw.mensagemEnviada({ id: id2 })).toEqual({ conversation: 'segundo' });
    expect(gw.mensagemEnviada({ id: 'desconhecido' })).toBeUndefined();
    expect(gw.mensagemEnviada({ id: null })).toBeUndefined();
  });

  it('aoEnviar receives the accumulated count right after each bubble goes out', async () => {
    const { gw, sock } = await makeGateway();
    const vistos: Array<{ enviados: number; jaNoSock: number }> = [];
    const r = await gw.entregarHumano(JID, plano, undefined, (enviados) =>
      vistos.push({ enviados, jaNoSock: sock.enviadas.length }),
    );
    expect(r.enviados).toBe(2);
    expect(vistos).toEqual([
      { enviados: 1, jaNoSock: 1 },
      { enviados: 2, jaNoSock: 2 },
    ]);
  });
});

describe('entregarHumano — v2', () => {
  it('long typing renews the composing (renewal step injected at 50 ms)', async () => {
    const { gw, sock } = await makeGateway();
    (gw as unknown as { renovarComposingMs: number }).renovarComposingMs = 50;
    await gw.entregarHumano(JID, [
      { tipo: 'digitando', ms: 230 },
      { tipo: 'enviar', texto: 'x' },
    ]);
    expect(sock.presencas.filter((p) => p === 'composing').length).toBeGreaterThanOrEqual(4);
  });

  it('quote: the bubble goes out with quoted from the cached received message; an unknown id sends without a quote', async () => {
    const { gw, sock } = await makeGateway();
    (gw as unknown as { lembrarRecebida(jid: string, wa: unknown): void }).lembrarRecebida(JID, {
      key: { id: 'ABC', remoteJid: JID, fromMe: false },
      message: { conversation: 'oi' },
    });
    await gw.entregarHumano(JID, [
      { tipo: 'enviar', texto: 'resp', citar: 'ABC' },
      { tipo: 'enviar', texto: 'sem', citar: 'NOPE' },
    ]);
    expect((sock.quotes[0] as { key: { id: string } }).key.id).toBe('ABC');
    expect(sock.quotes[1]).toBeUndefined();
  });

  it('marcarLido reads the jid last received; sendPresence forwards available/unavailable', async () => {
    const { gw, sock } = await makeGateway();
    (gw as unknown as { lastIncomingKey: Map<string, unknown> }).lastIncomingKey.set(JID, {
      id: 'K',
      remoteJid: JID,
    });
    await gw.marcarLido(JID);
    expect(sock.lidas).toBe(1);
    await gw.sendPresence('available');
    await gw.sendPresence('unavailable');
    expect(sock.presencas.slice(-2)).toEqual(['available', 'unavailable']);
  });
});
