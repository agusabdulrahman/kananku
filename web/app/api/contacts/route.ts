import { NextResponse } from "next/server";
import {
  buildContacts,
  dmJidOf,
  nameOf,
  roleOf,
  type Role,
} from "@/lib/contacts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface ContactEntry {
  /** Clean number (digits only). Real phone when known; otherwise the id (LID). */
  number: string;
  /** DM JID ready to send, or null when the phone was not resolved. */
  jid: string | null;
  /** Resolved name (pushName/notify or the number if unknown). */
  name: string;
  /** Role in the conversation: "team" | "client" (never "me" — the account itself is excluded). */
  role: Exclude<Role, "me">;
  /** True when there is a real phone → a DM can be sent safely. */
  dmReady: boolean;
}

export async function GET() {
  try {
    const contacts = await buildContacts();
    const entries: ContactEntry[] = [];
    // Dedup: the sidecar indexes the same person by LID and by phone — collapses
    // by the DM destination (or by the id when no phone is resolved).
    const seen = new Set<string>();

    for (const [id] of contacts.names.entries()) {
      // Excludes the account itself.
      if (contacts.ownIds.has(id)) continue;
      // Ids with no digits (system, etc.) — skips.
      if (!id || !/^\d+$/.test(id)) continue;

      const jid = dmJidOf(contacts, id); // real phone, or null if only a LID
      const dmReady = jid !== null;
      // Displayed number: the real phone when there is one, otherwise the id itself.
      const number = jid ? (jid.split("@")[0] ?? id) : id;

      const dedupKey = jid ?? `lid:${id}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const role = roleOf(contacts, id) as Exclude<Role, "me">;
      entries.push({ number, jid, name: nameOf(contacts, id), role, dmReady });
    }

    // Sorts: DM-ready first, then team vs client, then by name.
    entries.sort((a, b) => {
      if (a.dmReady !== b.dmReady) return a.dmReady ? -1 : 1;
      if (a.role !== b.role) return a.role === "team" ? -1 : 1;
      return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
    });

    return NextResponse.json(entries);
  } catch {
    return NextResponse.json(
      { error: "Erro ao carregar contatos" },
      { status: 500 },
    );
  }
}
