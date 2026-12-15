/** Window (ms) within which consecutive messages from the SAME sender count
 * as a burst (the person sending several things in a row about the same
 * subject: video + "olha isso" + audio). 90s covers the time to record/attach. */
const RAJADA_MS = 90_000;

interface ComRemetenteETempo {
  de: string;
  timestamp: string;
}

/**
 * Marks bursts: sequences of consecutive messages from the SAME sender with
 * less than RAJADA_MS between one and the next. Each burst with 2+ messages gets
 * a `rajada` (sequential id 1,2,3...); isolated messages stay without the field.
 * Without this, "video + text + audio" in a single go become loose items and the AI
 * may mix subjects or separate what was together.
 *
 * PURE: mutates each item adding `rajada?`, and returns the same list. Expects the
 * list in chronological order (as ler_mensagens delivers it).
 */
export function marcarRajadas<T extends ComRemetenteETempo>(msgs: T[]): (T & { rajada?: number })[] {
  let rajadaId = 0;
  let i = 0;
  while (i < msgs.length) {
    // Estende a janela enquanto for o mesmo remetente e o gap for curto.
    let j = i + 1;
    while (
      j < msgs.length &&
      msgs[j].de === msgs[i].de &&
      new Date(msgs[j].timestamp).getTime() - new Date(msgs[j - 1].timestamp).getTime() < RAJADA_MS
    ) {
      j++;
    }
    if (j - i >= 2) {
      rajadaId++;
      for (let k = i; k < j; k++) (msgs[k] as T & { rajada?: number }).rajada = rajadaId;
    }
    i = j;
  }
  return msgs as (T & { rajada?: number })[];
}
