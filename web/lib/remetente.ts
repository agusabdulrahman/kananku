/** What suffices from a messages.jsonl line to know who wrote it. */
type LinhaComRemetente = { sender?: string; fromMe?: boolean; groupJid?: string };

/**
 * Sender of a messages.jsonl line. A message received in a DM may be
 * recorded with an empty `sender`: whoever wrote it is the other side of the conversation, the
 * `groupJid`. In a group there is no way to know, and the recorded value comes back as it is.
 */
export function remetenteDaLinha(m: LinhaComRemetente): string | undefined {
  if (m.sender || m.fromMe) return m.sender;
  const jid = m.groupJid ?? '';
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid') ? jid : m.sender;
}
