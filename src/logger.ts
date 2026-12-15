import pino from 'pino';

const level = process.env.LOG_LEVEL ?? 'info';
const usePretty = process.env.NODE_ENV !== 'production';

/** Root logger of the application. */
export const logger = pino({
  level,
  ...(usePretty
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
});

/** Logger dedicated to Baileys (tends to be noisy) with its own level. */
const baileysBase = logger.child(
  { module: 'baileys' },
  { level: process.env.BAILEYS_LOG_LEVEL ?? 'warn' },
);

/**
 * Known, BENIGN Baileys noise that we filter out of the log (does not affect message
 * collection). Each entry is matched by substring against the log message.
 *
 * - "blocked on missing key": app-state sync (archive/pin/mute/mark as
 *   read: chat settings you change ON THE PHONE) resent every ~10min.
 *   Baileys cannot find the app-state-sync-key for a snapshot record (typical of
 *   an auth/ migrated between machines), tries twice and "parks" it. This is
 *   intentional rc behavior to survive with partial state; messaging/media/
 *   reactions stay intact. Silencing only this line keeps the other warns.
 *
 * - "No session found to decrypt message" + "transaction failed, rolling back":
 *   on a GROUP message (skmsg = SenderKey), Baileys runs into the sender key
 *   of a participant it has not yet received in this session — typical on
 *   RECONNECTION, for msgs that arrived while the Mac was off. It does not bring the collector down
 *   nor affect other groups; the next msgs in the same group decrypt normally.
 *   We filter only this specific cause (No session found); a decrypt error
 *   with ANOTHER cause still shows up.
 */
const BAILEYS_LOG_NOISE = [
  'blocked on missing key',
  'transaction failed, rolling back',
];

function isBaileysNoise(args: unknown[]): boolean {
  // Baileys calls logger.warn(msg), logger.warn(obj, msg) — and in that case the noise
  // we want to match may be either in the `msg` string or inside the context `obj`
  // (e.g. "failed to decrypt message" comes as msg, but the benign
  // cause "No session found" comes in obj.err.message). We match against the msg AND
  // against the serialized object to catch both.
  const msg = typeof args[0] === 'string' ? args[0] : typeof args[1] === 'string' ? args[1] : '';
  if (BAILEYS_LOG_NOISE.some((needle) => msg.includes(needle))) return true;
  // "failed to decrypt message" is only benign when the cause is "No session found"
  // (reconnection). Other decrypt causes keep showing up.
  if (msg.includes('failed to decrypt message')) {
    const ctx = typeof args[0] === 'object' && args[0] ? JSON.stringify(args[0]) : '';
    return ctx.includes('No session found to decrypt message');
  }
  return false;
}

type PinoLike = typeof baileysBase;

/** Wraps a pino logger dropping only the known warn/error noise; the rest
 * passes through intact. Recursive on `.child()`: Baileys derives children internally and
 * logs on them, so the filter must follow the tree (otherwise the noise leaks
 * through the children). */
function filterNoise(base: PinoLike): PinoLike {
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'warn' || prop === 'error') {
        return (...args: unknown[]) => {
          if (isBaileysNoise(args)) return;
          return (target[prop as 'warn' | 'error'] as (...a: unknown[]) => void)(...args);
        };
      }
      if (prop === 'child') {
        return (...args: unknown[]) =>
          filterNoise((target.child as unknown as (...a: unknown[]) => PinoLike)(...args));
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export const baileysLogger = filterNoise(baileysBase);
