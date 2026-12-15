export type CicloIluminacaoModo = 'auto' | 'dia' | 'tarde' | 'noite';
export type FaseIluminacao = 'dia' | 'tarde' | 'noite';

export interface InfoFaseIluminacao {
  fase: FaseIluminacao;
  rotulo: string;
  icone: string;
  descricao: string;
  corAmbiente: string; // fill tint over the map
  intensidadeLuz: number; // 0 (no artificial light) to 1 (strong lights on)
}

export function getHorarioBrasilia(): { hora: number; minuto: number; texto: string } {
  try {
    const agora = new Date();
    const formatter = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const partes = formatter.formatToParts(agora);
    const hora = Number(partes.find((p) => p.type === 'hour')?.value ?? agora.getHours());
    const minuto = Number(partes.find((p) => p.type === 'minute')?.value ?? agora.getMinutes());
    const texto = `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
    return { hora, minuto, texto };
  } catch {
    const agora = new Date();
    const hora = agora.getHours();
    const minuto = agora.getMinutes();
    return {
      hora,
      minuto,
      texto: `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`,
    };
  }
}

export function resolverFase(modo: CicloIluminacaoModo): FaseIluminacao {
  if (modo !== 'auto') return modo;
  const { hora } = getHorarioBrasilia();
  // 06h00 to 17h00: Bright day
  // 17h00 to 19h00: Afternoon / Sunset (soft golden hour)
  // 19h00 to 06h00: Cozy night with lamps and monitors on
  if (hora >= 6 && hora < 17) return 'dia';
  if (hora >= 17 && hora < 19) return 'tarde';
  return 'noite';
}

export function getInfoFase(fase: FaseIluminacao): InfoFaseIluminacao {
  switch (fase) {
    case 'dia':
      return {
        fase: 'dia',
        rotulo: 'Dia Claro',
        icone: '☀️',
        descricao: 'Luz natural do dia em Brasília',
        corAmbiente: 'rgba(255, 255, 255, 0)',
        intensidadeLuz: 0,
      };
    case 'tarde':
      return {
        fase: 'tarde',
        rotulo: 'Pôr do Sol',
        icone: '🌅',
        descricao: 'Golden hour âmbar das 17h às 19h',
        corAmbiente: 'rgba(255, 140, 40, 0.14)',
        intensidadeLuz: 0.35,
      };
    case 'noite':
      return {
        fase: 'noite',
        rotulo: 'Noite',
        icone: '🌙',
        descricao: 'Luz ambiente noturna com monitores e luminárias acesos',
        corAmbiente: 'rgba(10, 14, 30, 0.52)',
        intensidadeLuz: 0.85,
      };
  }
}
