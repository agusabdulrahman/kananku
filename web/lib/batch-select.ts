/** Default cap of items in a transcription batch per call. Prevents a single
 * MCP call from getting stuck downloading/transcribing dozens of media (which used to hang
 * silently). Local ones are fast; cloud ones download in parallel, but with a
 * low cap so as not to blow up. */
export const BATCH_LIMIT = 8;

export interface BatchPlan {
  /** mediaPaths to process in this call: all the local ones + the cloud ones up to the
   * total cap. Local first (they are fast), then the cloud ones. */
  processar: string[];
  /** How many were left over beyond the cap (the AI calls again to continue). */
  restantes: number;
  /** Of the `processar`, how many will come from the cloud (download on demand, in parallel). */
  daNuvem: number;
}

/**
 * Decides what a transcription batch processes, WITH NO I/O. Includes the cloud ones
 * (download on demand), but with a cap: prioritizes local ones (fast), fills in with the
 * cloud ones up to `limite` in total. The original hang came from processing ALL
 * with no cap and in series; here the cap + the parallel download (in transcribeBatch)
 * prevent that. `locais` is the set already on disk (checked via isMediaLocal).
 */
export function selectBatch(
  mediaPaths: string[],
  locais: ReadonlySet<string>,
  limite: number = BATCH_LIMIT,
): BatchPlan {
  const ordenado = [
    ...mediaPaths.filter((mp) => locais.has(mp)),
    ...mediaPaths.filter((mp) => !locais.has(mp)),
  ];
  const processar = ordenado.slice(0, limite);
  const restantes = ordenado.length - processar.length;
  const daNuvem = processar.filter((mp) => !locais.has(mp)).length;
  return { processar, restantes, daNuvem };
}
