import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { assertPublicHttpUrl, downloadPublicUrl, isBlockedIp } from './safe-url';

describe('isBlockedIp', () => {
  it('blocks loopback, private, link-local/metadata and CGNAT', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1', // CGNAT / Tailscale
      '0.0.0.0',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1', // IPv4 mapped into IPv6
      '::ffff:7f00:1', // the same, in hex (this is how the URL normalizes it)
      '::ffff:a9fe:a9fe', // metadata, mapped in hex
      '::127.0.0.1', // IPv4-compatible (legacy)
      '64:ff9b::a9fe:a9fe', // NAT64 pointing at the metadata
      '2002:7f00:1::', // 6to4 embedding 127.0.0.1
      '224.0.0.1', // multicast
      '239.255.255.250',
      '240.0.0.1', // reserved
      '255.255.255.255',
      '198.18.0.1', // benchmark
      '192.0.0.8',
      'ff02::1', // multicast IPv6
      'fec0::1', // site-local
      'nao-e-ip',
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it('lets public IPs through', () => {
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '172.32.0.1',
      '93.184.216.34',
      '2606:4700::1111',
      '::ffff:8.8.8.8',
      '2002:808:808::', // 6to4 of a public IP
    ]) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });
});

describe('assertPublicHttpUrl', () => {
  it('rejects a non-http scheme', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow('http(s)');
    await expect(assertPublicHttpUrl('nao-e-url')).rejects.toThrow('invalid url');
  });

  it('rejects a host that resolves to loopback', async () => {
    await expect(assertPublicHttpUrl('http://127.0.0.1:4310/send-media')).rejects.toThrow(
      'internal/private',
    );
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(
      'internal/private',
    );
  });
});

describe('assertPublicHttpUrl with a literal IPv6', () => {
  it('rejects [::1] and hex-mapped IPv4 for the right reason', async () => {
    await expect(assertPublicHttpUrl('http://[::1]:4310/')).rejects.toThrow('internal/private');
    await expect(assertPublicHttpUrl('http://[::ffff:127.0.0.1]/')).rejects.toThrow(
      'internal/private',
    );
  });
});

describe('downloadPublicUrl', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
  });

  async function subir(handler: Parameters<typeof createServer>[1]): Promise<string> {
    const s = createServer(handler);
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  }
  // In the test the server is local: allows 127.0.0.1 and keeps the rest of the rule.
  const soLocal = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);

  it('downloads the body', async () => {
    const base = await subir((_q, r) => r.end('conteudo'));
    const buf = await downloadPublicUrl(`${base}/a`, { maxBytes: 1024, isBlocked: soLocal });
    expect(buf.toString()).toBe('conteudo');
  });

  it('validates the destination of each redirect', async () => {
    const base = await subir((q, r) => {
      if (q.url === '/ok') return r.end('ok');
      r.writeHead(302, {
        location: q.url === '/interno' ? 'http://169.254.169.254/' : '/ok',
      }).end();
    });
    await expect(
      downloadPublicUrl(`${base}/vai`, { maxBytes: 1024, isBlocked: soLocal }),
    ).resolves.toEqual(Buffer.from('ok'));
    await expect(
      downloadPublicUrl(`${base}/interno`, { maxBytes: 1024, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('internal/private') });
  });

  it('checks the IP at connection: a name that resolves to a blocked address does not connect', async () => {
    const base = await subir((_q, r) => r.end('nao devia chegar'));
    // default rule: localhost resolves to loopback, which is blocked in the socket lookup
    const porNome = base.replace('127.0.0.1', 'localhost');
    await expect(downloadPublicUrl(`${porNome}/a`, { maxBytes: 1024 })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('internal/private'),
    });
  });

  it('cuts at the cap even without content-length', async () => {
    const base = await subir((_q, r) => {
      r.write(Buffer.alloc(600));
      r.end(Buffer.alloc(600));
    });
    await expect(
      downloadPublicUrl(`${base}/a`, { maxBytes: 1000, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 413 });
  });

  it('gives up after the time limit', async () => {
    const base = await subir(() => {}); // never responds
    await expect(
      downloadPublicUrl(`${base}/a`, { maxBytes: 1000, timeoutMs: 200, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 504 });
  });

  it('stops after too many redirects', async () => {
    const base = await subir((_q, r) => r.writeHead(302, { location: '/de-novo' }).end());
    await expect(
      downloadPublicUrl(`${base}/a`, { maxBytes: 1000, maxRedirects: 2, isBlocked: soLocal }),
    ).rejects.toMatchObject({ status: 502, message: 'redirects demais' });
  });
});
