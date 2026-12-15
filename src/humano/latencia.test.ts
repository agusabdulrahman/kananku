import { describe, expect, it } from 'vitest';
import {
  calcularLatencia,
  type EntradaLatencia,
  estimarConsumo,
  fatorHora,
  LATENCIA,
  lognormal,
} from './latencia';

function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

const base: EntradaLatencia = {
  gapDesdeCliente_s: 20,
  hora: 14,
  diaSemana: 2,
  latenciaClienteMediana_s: null,
  latenciaOperadorMediana_s: null,
  foraDoExpediente: false,
  segurarPor_s: null,
  urgencia: 'normal',
  decorrido_s: 0,
  latenciaMaxima_s: LATENCIA.latenciaMaximaPadrao_s,
};

describe('calcularLatencia — regimes', () => {
  it('urgencia agora: only the cancellation window (5 s), immediate seen', () => {
    const s = calcularLatencia({ ...base, urgencia: 'agora' }, seeded(1));
    expect(s).toEqual({
      esperaAteLer_s: 0,
      esperaAteDigitar_s: LATENCIA.janelaCancelamento_s,
      regime: 'agora',
    });
  });

  it('active conversation (gap < 13 min): 1000 draws stay in [5 s, 240 s] with a median between 20 and 45 s', () => {
    const rng = seeded(7);
    const xs = Array.from(
      { length: 1000 },
      () => calcularLatencia(base, rng).esperaAteDigitar_s,
    ).sort((a, b) => a - b);
    expect(xs[0]).toBeGreaterThanOrEqual(5);
    expect(xs[999]).toBeLessThanOrEqual(240);
    const med = xs[500]!;
    expect(med).toBeGreaterThanOrEqual(20);
    expect(med).toBeLessThanOrEqual(45);
    expect(calcularLatencia(base, seeded(3)).regime).toBe('ativa');
  });

  it('cold conversation (gap ≥ 13 min or no client message): falls into the measured ranges', () => {
    const rng = seeded(11);
    const xs = Array.from(
      { length: 2000 },
      () => calcularLatencia({ ...base, gapDesdeCliente_s: 3600 }, rng).esperaAteDigitar_s,
    );
    const frac = (lo: number, hi: number) => xs.filter((x) => x >= lo && x < hi).length / xs.length;
    expect(frac(0, 60)).toBeGreaterThan(0.45);
    expect(frac(0, 60)).toBeLessThan(0.67);
    expect(frac(3600, 14401)).toBeGreaterThan(0.08);
    expect(Math.max(...xs)).toBeLessThanOrEqual(LATENCIA.latenciaMaximaPadrao_s);
    expect(calcularLatencia({ ...base, gapDesdeCliente_s: null }, rng).regime).toBe('fria');
  });

  it('urgencia calma forces the cold regime even in an active conversation', () => {
    expect(calcularLatencia({ ...base, urgencia: 'calma' }, seeded(2)).regime).toBe('fria');
  });
});

describe('calcularLatencia — modificadores', () => {
  it('reciprocity: geometric mean with the client median (and the operator one when it exists)', () => {
    const rngMediana = () => 0.5;
    const solo = calcularLatencia(base, rngMediana).esperaAteDigitar_s;
    const cliente = calcularLatencia(
      { ...base, latenciaClienteMediana_s: 480 },
      rngMediana,
    ).esperaAteDigitar_s;
    expect(cliente).toBeCloseTo(Math.sqrt(solo * 480), 0);
    const ambos = calcularLatencia(
      { ...base, latenciaClienteMediana_s: 480, latenciaOperadorMediana_s: 60 },
      rngMediana,
    ).esperaAteDigitar_s;
    expect(ambos).toBeCloseTo(Math.cbrt(solo * 480 * 60), 0);
  });

  it('local hour and weekend multiply', () => {
    expect(fatorHora(3, 2)).toBe(4);
    expect(fatorHora(8, 2)).toBe(1.5);
    expect(fatorHora(14, 2)).toBe(1);
    expect(fatorHora(22, 2)).toBe(1.8);
    expect(fatorHora(14, 0)).toBe(1.5);
    expect(fatorHora(3, 6)).toBe(6);
  });

  it('outside business hours ×2.5 without holding; with segurarPor_s the wait covers up to the opening', () => {
    const rng = () => 0.5;
    const dentro = calcularLatencia(base, rng).esperaAteDigitar_s;
    const fora = calcularLatencia({ ...base, foraDoExpediente: true }, rng).esperaAteDigitar_s;
    expect(fora).toBeCloseTo(Math.min(dentro * 2.5, 240), 0);
    const segurado = calcularLatencia({ ...base, foraDoExpediente: true, segurarPor_s: 9000 }, rng);
    expect(segurado.esperaAteDigitar_s).toBe(9000);
    expect(segurado.esperaAteLer_s).toBeLessThanOrEqual(9000);
  });

  it('discounts the time already spent by the agent, but never below the 5 s window', () => {
    const rng = () => 0.5;
    const cheio = calcularLatencia(base, rng).esperaAteDigitar_s;
    const parcial = calcularLatencia({ ...base, decorrido_s: 10 }, rng).esperaAteDigitar_s;
    expect(parcial).toBeCloseTo(Math.max(5, cheio - 10), 5);
    expect(calcularLatencia({ ...base, decorrido_s: 10_000 }, rng).esperaAteDigitar_s).toBe(5);
  });

  it('clamp at the chat maximum latency', () => {
    const s = calcularLatencia(
      { ...base, gapDesdeCliente_s: 7200, latenciaMaxima_s: 120 },
      () => 0.99,
    );
    expect(s.esperaAteDigitar_s).toBeLessThanOrEqual(120);
  });

  it('seen: ≤ typing wait; 2 s floor in an active conversation', () => {
    const rng = seeded(5);
    for (let i = 0; i < 200; i++) {
      const s = calcularLatencia(base, rng);
      expect(s.esperaAteLer_s).toBeLessThanOrEqual(s.esperaAteDigitar_s);
      expect(s.esperaAteLer_s).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('lognormal', () => {
  it('rng 0.5 returns the median', () => {
    expect(lognormal(30, 0.9, () => 0.5)).toBeCloseTo(30, 6);
  });
});

describe('estimarConsumo — time to watch/listen/read what the client sent', () => {
  const amostras = (p: Parameters<typeof estimarConsumo>[0], n = 500) => {
    const rng = seeded(13);
    return Array.from({ length: n }, () => estimarConsumo(p, rng)).sort((a, b) => a - b);
  };

  it('5 min video: between 0.6× and 1.3× the duration, never the same value', () => {
    const xs = amostras([{ type: 'video', duracao_s: 300 }]);
    expect(xs[0]).toBeGreaterThanOrEqual(180);
    expect(xs[xs.length - 1]).toBeLessThanOrEqual(390);
    expect(new Set(xs).size).toBeGreaterThan(400);
  });

  it('audio: between 0.5× and 1.1× (sometimes sped up)', () => {
    const xs = amostras([{ type: 'audio', duracao_s: 60 }]);
    expect(xs[0]).toBeGreaterThanOrEqual(30);
    expect(xs[xs.length - 1]).toBeLessThanOrEqual(66);
  });

  it('document: grows with pages, with a per-document cap', () => {
    const curto = amostras([{ type: 'document', paginas: 1 }]);
    const longo = amostras([{ type: 'document', paginas: 10 }]);
    expect(longo[250]!).toBeGreaterThan(curto[250]! * 3);
    const enorme = amostras([{ type: 'document', paginas: 500 }]);
    expect(enorme[enorme.length - 1]).toBeLessThanOrEqual(LATENCIA.consumoDocTeto_s);
  });

  it('media with no recorded duration uses a default, text counts by length, sums everything', () => {
    expect(amostras([{ type: 'video' }])[0]).toBeGreaterThan(0);
    const texto = estimarConsumo([{ type: 'text', text: 'x'.repeat(170) }], () => 0.5);
    expect(texto).toBeCloseTo(10, 0);
    const soma = estimarConsumo(
      [
        { type: 'text', text: 'x'.repeat(170) },
        { type: 'text', text: 'x'.repeat(170) },
      ],
      () => 0.5,
    );
    expect(soma).toBeCloseTo(20, 0);
    expect(estimarConsumo([], () => 0.5)).toBe(0);
  });
});

describe('calcularLatencia — consumption floor and human time', () => {
  const amostrar = (e: EntradaLatencia, n = 1000, seed = 21) => {
    const rng = seeded(seed);
    return Array.from({ length: n }, () => calcularLatencia(e, rng).esperaAteDigitar_s).sort(
      (a, b) => a - b,
    );
  };

  it('a long video becomes the wait floor, limited to the 4 min cap', () => {
    const xs = amostrar({ ...base, gapDesdeCliente_s: 20, consumo_s: 300 });
    expect(xs[0]).toBeGreaterThanOrEqual(LATENCIA.pisoTeto_s - 1);
    expect(xs[xs.length - 1]).toBeLessThanOrEqual(LATENCIA.ativaMax_s);
  });

  it('consumption already covered by the time since the message delays nothing', () => {
    const rng = () => 0.5;
    const sem = calcularLatencia({ ...base, gapDesdeCliente_s: 400 }, rng).esperaAteDigitar_s;
    const com = calcularLatencia({ ...base, gapDesdeCliente_s: 400, consumo_s: 300 }, rng);
    expect(com.esperaAteDigitar_s).toBe(sem);
  });

  it('human time of ~20 min (fixing a bug): wait of 1.5 to 4 min, varying', () => {
    const xs = amostrar({ ...base, tempoHumano_s: 1200 });
    const med = xs[500]!;
    expect(med).toBeGreaterThanOrEqual(110);
    expect(med).toBeLessThanOrEqual(180);
    expect(xs[xs.length - 1]).toBeLessThanOrEqual(LATENCIA.pisoTeto_s);
    expect(new Set(xs).size).toBeGreaterThan(500);
  });

  it('time the agent spent working is discounted from the human time', () => {
    const rng = () => 0.5;
    const semTrabalho = calcularLatencia({ ...base, tempoHumano_s: 1200 }, rng).esperaAteDigitar_s;
    const trabalhou = calcularLatencia(
      { ...base, tempoHumano_s: 1200, decorrido_s: 600 },
      rng,
    ).esperaAteDigitar_s;
    expect(trabalhou).toBeLessThan(semTrabalho);
    expect(trabalhou).toBe(calcularLatencia({ ...base, decorrido_s: 600 }, rng).esperaAteDigitar_s);
  });

  it('a short reply (human time of seconds) stays as today', () => {
    const hoje = amostrar(base);
    const curta = amostrar({ ...base, tempoHumano_s: 5 });
    expect(curta[500]!).toBeLessThanOrEqual(hoje[500]! + 3);
  });

  it("'agora' stays at 5 s, but does not skip the time to watch a long video", () => {
    const rng = seeded(4);
    const ok = calcularLatencia({ ...base, urgencia: 'agora', tempoHumano_s: 1200 }, rng);
    expect(ok.esperaAteDigitar_s).toBe(LATENCIA.janelaCancelamento_s);
    const video = calcularLatencia({ ...base, urgencia: 'agora', consumo_s: 300 }, rng);
    expect(video.regime).toBe('agora');
    expect(video.esperaAteDigitar_s).toBe(LATENCIA.pisoTeto_s);
    expect(video.esperaAteLer_s).toBe(0);
  });

  it('seen goes out before the consumption time, and the chat maximum latency still rules', () => {
    const s = calcularLatencia({ ...base, consumo_s: 200 }, () => 0.5);
    expect(s.esperaAteDigitar_s - s.esperaAteLer_s).toBeGreaterThanOrEqual(175);
    const teto = calcularLatencia({ ...base, consumo_s: 300, latenciaMaxima_s: 60 }, () => 0.5);
    expect(teto.esperaAteDigitar_s).toBeLessThanOrEqual(60);
  });
});
