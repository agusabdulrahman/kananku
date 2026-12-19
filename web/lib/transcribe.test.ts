import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dataDir: string;
beforeEach(async () => {
  vi.resetModules();
  dataDir = await mkdtemp(join(tmpdir(), 'wac-tx-'));
  vi.stubEnv('WAC_DATA_DIR', dataDir);
  vi.stubEnv('WAC_MCP_REMOTE', '');
  vi.stubEnv('WAC_CLOUD_URL', '');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(dataDir, { recursive: true, force: true });
});

describe('mediaPathPorId', () => {
  const msgs = [
    { id: 'A1', type: 'audio' as const, mediaPath: 'g/audio/a1.ogg' },
    { id: 'T1', type: 'text' as const, mediaPath: null },
    { id: 'P1', type: 'video' as const, mediaPath: null },
  ];
  it('finds an audio\'s mediaPath by the message id', async () => {
    const { mediaPathPorId } = await import('./transcribe');
    expect(mediaPathPorId(msgs, 'A1')).toEqual({ ok: true, mediaPath: 'g/audio/a1.ogg' });
  });
  it('the id of a text message has nothing to transcribe', async () => {
    const { mediaPathPorId } = await import('./transcribe');
    expect(mediaPathPorId(msgs, 'T1')).toMatchObject({ ok: false });
  });
  it('an unknown id explains that it was not found', async () => {
    const { mediaPathPorId } = await import('./transcribe');
    expect(mediaPathPorId(msgs, 'ZZ')).toMatchObject({ ok: false, motivo: expect.stringContaining('ZZ') });
  });
});

describe('transcribeBatch — cache local', () => {
  it('media already transcribed here does not take a batch slot: goes to emCache and the batch advances', async () => {
    await mkdir(join(dataDir, 'g', 'transcripts'), { recursive: true });
    await writeFile(join(dataDir, 'g', 'transcripts', 'a1.ogg.txt'), 'texto do a1\n');
    const { transcribeBatch } = await import('./transcribe');
    const r = await transcribeBatch('g', ['g/audio/a1.ogg', 'g/audio/a2.ogg'], 1);
    expect(r.emCache).toEqual(['g/audio/a1.ogg']);
    // a2 exists neither locally nor in the cloud → isolated failure, does not count as transcribed
    expect(r.textos).toEqual([]);
    expect(r.restantes).toBe(0);
  });
});

describe('publicarTranscricao', () => {
  it('in remote mode uploads the text to /api/transcripts (the cloud learns it was already transcribed)', async () => {
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const { publicarTranscricao } = await import('./transcribe');
    await publicarTranscricao('g', 'g/audio/a1.ogg', 'texto');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://nuvem.exemplo/api/transcripts',
      expect.objectContaining({ body: JSON.stringify({ slug: 'g', mediaPath: 'g/audio/a1.ogg', text: 'texto' }) }),
    );
  });
  it('in local mode does nothing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { publicarTranscricao } = await import('./transcribe');
    await publicarTranscricao('g', 'g/audio/a1.ogg', 'texto');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('transcribe — backend whispercpp', () => {
  // spawn falso: cada comando decide o resultado; o registro guarda os argumentos.
  type Resultado = { code: number } | { erro: Error };
  let chamadas: { cmd: string; args: string[] }[];
  function falsoSpawn(decide: (cmd: string, args: string[]) => Promise<Resultado>) {
    return (cmd: string, args: string[]) => {
      chamadas.push({ cmd, args });
      const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter };
      child.stderr = new EventEmitter();
      queueMicrotask(async () => {
        const r = await decide(cmd, args);
        if ('erro' in r) child.emit('error', r.erro);
        else child.emit('close', r.code);
      });
      return child;
    };
  }
  async function instalarFalso(decide: (cmd: string, args: string[]) => Promise<Resultado>) {
    vi.doMock('node:child_process', async () => ({
      ...(await vi.importActual<typeof import('node:child_process')>('node:child_process')),
      spawn: falsoSpawn(decide),
    }));
  }
  const valorDe = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

  beforeEach(() => {
    chamadas = [];
    vi.stubEnv('TRANSCRIBE_BACKEND', 'whispercpp');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('WAC_WHISPERCPP_MODEL', join(dataDir, 'ggml-base.bin'));
  });
  afterEach(() => {
    vi.doUnmock('node:child_process');
  });

  it('TRANSCRIBE_BACKEND=whispercpp uses the local binary (not OpenRouter) and errors citing the binary when it does not exist', async () => {
    const bin = join(dataDir, 'nao-existe-whisper-cli');
    vi.stubEnv('WAC_WHISPERCPP_BIN', bin);
    await mkdir(join(dataDir, 'g', 'audio'), { recursive: true });
    await writeFile(join(dataDir, 'g', 'audio', 'a1.ogg'), 'x');
    await instalarFalso(async (cmd) =>
      cmd === bin ? { erro: new Error(`spawn ${bin} ENOENT`) } : { code: 0 },
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { transcribe } = await import('./transcribe');
    await expect(transcribe('g', 'g/audio/a1.ogg')).rejects.toThrow(bin);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('converts the .ogg to 16 kHz mono WAV with ffmpeg, runs whisper-cli with -l/-otxt and returns the trimmed text', async () => {
    const bin = join(dataDir, 'whisper-cli-falso');
    const modelo = join(dataDir, 'ggml-base.bin');
    vi.stubEnv('WAC_WHISPERCPP_BIN', bin);
    vi.stubEnv('WAC_WHISPERCPP_MODEL', modelo);
    await mkdir(join(dataDir, 'g', 'audio'), { recursive: true });
    await writeFile(join(dataDir, 'g', 'audio', 'a1.ogg'), 'x');
    let saida = '';
    await instalarFalso(async (cmd, args) => {
      if (cmd === 'ffmpeg') {
        await writeFile(args[args.length - 1], 'wav');
        return { code: 0 };
      }
      saida = valorDe(args, '-of');
      await writeFile(`${saida}.txt`, '  olá, tudo bem?\n');
      return { code: 0 };
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { transcribe } = await import('./transcribe');
    await expect(transcribe('g', 'g/audio/a1.ogg')).resolves.toBe('olá, tudo bem?');

    const ff = chamadas.find((c) => c.cmd === 'ffmpeg');
    expect(ff?.args).toEqual(expect.arrayContaining(['-ar', '16000', '-ac', '1']));
    expect(ff?.args).toContain(join(dataDir, 'g', 'audio', 'a1.ogg'));
    const wcpp = chamadas.find((c) => c.cmd === bin);
    expect(valorDe(wcpp!.args, '-m')).toBe(modelo);
    expect(valorDe(wcpp!.args, '-f')).toBe(ff!.args[ff!.args.length - 1]);
    expect(valorDe(wcpp!.args, '-l')).toBe('pt');
    expect(wcpp!.args).toEqual(expect.arrayContaining(['-otxt', '-np']));
    // the temp file vanishes after reading
    await expect(readFile(`${saida}.txt`, 'utf8')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
