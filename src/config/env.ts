import { z } from 'zod';

/** Optional port: empty (`WAC_CONTROL_PORT=`) counts as unset, not as 0. */
const PortaOpcional = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.coerce.number().int().positive().optional(),
);

const EnvSchema = z.object({
  /** WhatsApp session folder (credentials). */
  AUTH_DIR: z.string().min(1).default('auth'),
  /** Root folder of the collected content. */
  DATA_DIR: z.string().min(1).default('data'),
  /** Group configuration file. */
  GROUPS_CONFIG: z.string().min(1).default('groups.config.json'),
  LOG_LEVEL: z.string().default('info'),
  BAILEYS_LOG_LEVEL: z.string().default('warn'),
  /** Port of the local control API (message sending). Only on 127.0.0.1.
   * Canonical name is WAC_CONTROL_PORT (the same one the panel uses); CONTROL_PORT
   * is still accepted as a fallback. With neither, it defaults to 4310. */
  WAC_CONTROL_PORT: PortaOpcional,
  CONTROL_PORT: PortaOpcional,
  /** Number with country code (digits only, e.g. 5511999999999) for headless pairing by
   * code (screenless server, like the cloud). Empty = QR flow in the terminal. */
  PAIR_NUMBER: z.string().trim().optional(),
  /** GitHub token (fine-grained, issues:write on the clients' repos) used by
   * Dispatch to apply a label and close the issue when the operator replies `ok N`/`não N`. */
  AGENTE_GITHUB_TOKEN: z.string().trim().optional(),
});

type EnvBruto = z.infer<typeof EnvSchema>;

export type Env = Omit<EnvBruto, 'WAC_CONTROL_PORT' | 'CONTROL_PORT'> & {
  /** Resolved port: WAC_CONTROL_PORT, else CONTROL_PORT, else 4310. */
  CONTROL_PORT: number;
};

const bruto = EnvSchema.parse(process.env);
const { WAC_CONTROL_PORT, CONTROL_PORT, ...resto } = bruto;

/** Config loaded and validated once at boot. */
export const env: Env = {
  ...resto,
  CONTROL_PORT: WAC_CONTROL_PORT ?? CONTROL_PORT ?? 4310,
};
