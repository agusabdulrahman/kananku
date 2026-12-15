/**
 * Asks the server to disconnect Google Agenda. Returns true only when the
 * server answered ok: the screen may only show "disconnected" after that.
 */
export async function pedirDesconexao(fazer: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fazer("/api/google/desconectar", { method: "POST" });
    return res.ok;
  } catch {
    return false;
  }
}
