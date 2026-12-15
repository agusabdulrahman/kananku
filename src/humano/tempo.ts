/**
 * Abortable sleep: resolves on timeout OR the moment the signal aborts; whoever
 * calls decides what to do (the delivery executor checks `signal.aborted` and stops).
 * Does not reject: cancelling a delivery is a normal flow, not an error.
 */
export function dormir(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
