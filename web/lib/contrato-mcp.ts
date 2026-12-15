/**
 * Arguments of the MCP definir_contrato tool for the contract patch. The tool uses
 * `limite_mensagens`; the contract stores `limiteMensagens`. Validation is the lib one.
 */
import type { Contrato, EstadoContrato } from './contratos';

export interface ArgsDefinirContrato {
  estado?: EstadoContrato;
  inicio?: string | null;
  fim?: string | null;
  valorMensal?: number | null;
  /** Client messages in 30 days that the plan allows; null removes the limit. */
  limite_mensagens?: number | null;
  nota?: string;
}

/** Only what came goes into the patch: an absent field does not touch the contract. */
export function patchDaTool({ limite_mensagens, ...resto }: ArgsDefinirContrato): Partial<Contrato> {
  return limite_mensagens === undefined ? resto : { ...resto, limiteMensagens: limite_mensagens };
}
