import { readdir, readFile, stat } from "node:fs/promises";
import { readTeam } from "./config";
import { CONTACTS_FILE, DATA_DIR, safeDataPath, TEAM_FILE } from "./paths";
import { remetenteDaLinha } from "./remetente";

export type Role = "me" | "team" | "client";

export interface Contacts {
  /** id (LID/number) -> name. */
  names: Map<string, string>;
  /** ids that are "you" (detected from the fromMe messages). */
  ownIds: Set<string>;
  /** ids marked as team. */
  teamIds: Set<string>;
  /**
   * user-part (LID OR phone) -> real phone (digits only), from the collector
   * `.contacts.json` sidecar. Empty if the sidecar does not exist (old collector).
   */
  phones: Map<string, string>;
  /** user-parts the sidecar knows as LID (privacy id, not a phone). */
  lids: Set<string>;
  /** True if the `.contacts.json` sidecar was loaded (new collector). */
  hasSidecar: boolean;
}

/** Entry of the contacts sidecar written by the collector. */
interface SidecarEntry {
  phone?: string;
  lid?: string;
  name?: string;
}
interface ContactSidecar {
  version?: number;
  contacts?: Record<string, SidecarEntry>;
}

/**
 * Reads the `.contacts.json` sidecar (LID↔phone↔name map). Returns empty maps
 * if the file does not exist/is corrupted — the panel keeps working.
 */
export async function readContactSidecar(): Promise<{
  phones: Map<string, string>;
  names: Map<string, string>;
  lids: Set<string>;
  hasSidecar: boolean;
}> {
  const phones = new Map<string, string>();
  const names = new Map<string, string>();
  const lids = new Set<string>();
  try {
    const raw = await readFile(CONTACTS_FILE, "utf8");
    const data = JSON.parse(raw) as ContactSidecar;
    for (const [key, entry] of Object.entries(data.contacts ?? {})) {
      if (entry.phone) phones.set(key, entry.phone);
      if (entry.name) names.set(key, entry.name);
      // The key is a LID when the collector registered it as such (entry.lid === key).
      if (entry.lid && entry.lid === key) lids.add(key);
    }
    return { phones, names, lids, hasSidecar: true };
  } catch {
    /* no sidecar (old collector) or invalid JSON — silent fallback */
    return { phones, names, lids, hasSidecar: false };
  }
}

/** Real phone (user-part) of an id, or null if unknown. */
export function phoneOf(c: Contacts, id: string): string | null {
  return c.phones.get(id) ?? null;
}

/**
 * DM JID ready to send (`<phone>@s.whatsapp.net`), or null when the
 * real phone is not known (the id is only a LID with no mapping). Never returns
 * a jid with an embedded LID — that would produce an invalid destination.
 */
export function dmJidOf(c: Contacts, id: string): string | null {
  // 1) Real phone known by the sidecar (covers id=LID and id=phone).
  const mapped = c.phones.get(id);
  if (mapped) return `${mapped}@s.whatsapp.net`;
  // 2) Sidecar says this id is a LID with no resolved phone → no DM.
  if (c.lids.has(id)) return null;
  // 3) No sidecar (old collector): keeps the previous behavior (id = number).
  //    With a sidecar but an unknown id: assumes a phone only if it looks like a number.
  if (!c.hasSidecar) return /^\d{6,}$/.test(id) ? `${id}@s.whatsapp.net` : null;
  return /^\d{6,}$/.test(id) ? `${id}@s.whatsapp.net` : null;
}

/** user-part of a jid: 250...@lid -> 250..., 55..:12@s.. -> 55.. */
export function numberFromJid(jid: string): string {
  return (jid.split("@")[0] ?? "").split(":")[0] ?? "";
}

/**
 * jid to SEND a DM, resolving the user-part through the sidecar — used by the
 * MCP `responder`. Critical: a LID (e.g. `100000000000001`) is NOT a phone;
 * building `<lid>@s.whatsapp.net` produces a nonexistent destination (the message vanishes with no error).
 *  - real phone known (mapped LID or already a phone) → `<phone>@s.whatsapp.net`;
 *  - known LID without a phone                         → `<lid>@lid` (valid destination);
 *  - digits only, nothing in the sidecar               → `<num>@s.whatsapp.net`;
 *  - otherwise                                         → null (does not send blindly).
 * Differs from `dmJidOf` (conservative, never returns `@lid`); here `@lid` is a
 * valid, proven send destination.
 */
export function sendableDmJid(c: Contacts, userPart: string): string | null {
  const phone = c.phones.get(userPart);
  if (phone) return `${phone}@s.whatsapp.net`;
  if (c.lids.has(userPart)) return `${userPart}@lid`;
  if (/^\d{8,}$/.test(userPart)) return `${userPart}@s.whatsapp.net`;
  return null;
}

export function roleOf(c: Contacts, id: string): Role {
  if (c.ownIds.has(id)) return "me";
  if (c.teamIds.has(id)) return "team";
  return "client";
}

// ---------- My team: one person, several ids ----------

/**
 * Person key: the phone the sidecar links to the id, or the id itself. The
 * WhatsApp identifies the same person by the LID and by the phone, depending on the
 * moment; both give the same key.
 */
export function pessoaDe(c: Pick<Contacts, "phones">, id: string): string {
  return c.phones.get(id) ?? id;
}

/** All the known ids of the given people: the key itself and the ids the sidecar links to it. */
function idsDasPessoas(c: Pick<Contacts, "phones">, pessoas: ReadonlySet<string>): Set<string> {
  const ids = new Set(pessoas);
  for (const [id, tel] of c.phones) if (pessoas.has(tel)) ids.add(id);
  return ids;
}

/** Marked ids expanded to all the ids of the same people. */
function timeExpandido(c: Pick<Contacts, "phones">, marcados: readonly string[]): Set<string> {
  return idsDasPessoas(c, new Set(marcados.map((id) => pessoaDe(c, id))));
}

/**
 * What to write to `.team.json` when marking or unmarking `id`: all the known
 * ids of each person who stays on the team. The collector queue compares the exact
 * id of the sender, so the person goes into the file whole.
 */
export function timeAlternado(
  c: Pick<Contacts, "phones">,
  marcados: readonly string[],
  id: string,
  team: boolean,
): string[] {
  const pessoas = new Set(marcados.map((m) => pessoaDe(c, m)));
  if (team) pessoas.add(pessoaDe(c, id));
  else pessoas.delete(pessoaDe(c, id));
  return [...idsDasPessoas(c, pessoas)];
}

export interface PessoaDoTime {
  /** Person key (phone when known); it is what the screen sends when marking. */
  id: string;
  /** All the ids under which they appear in conversations. */
  ids: string[];
  name: string;
  role: "team" | "client";
}

/** Readable name of the person: the first one that is not just a number. */
function nomeDaPessoa(c: Contacts, ids: readonly string[]): string {
  const nomes = ids.map((id) => c.names.get(id) ?? id);
  return nomes.find((n) => !/^\d+$/.test(n)) ?? nomes[0] ?? "";
}

/** One row per person (LID and phone together), without you. */
export function pessoasDoTime(c: Contacts): PessoaDoTime[] {
  const grupos = new Map<string, string[]>();
  for (const id of c.names.keys()) {
    const chave = pessoaDe(c, id);
    const ids = grupos.get(chave);
    if (ids) ids.push(id);
    else grupos.set(chave, [id]);
  }
  const linhas: PessoaDoTime[] = [];
  for (const [chave, todos] of grupos) {
    // Only the id that counts as you leaves; the person continues through the other ones.
    const ids = todos.filter((id) => !c.ownIds.has(id));
    if (ids.length === 0) continue;
    const noTime = c.teamIds.has(chave) || ids.some((id) => c.teamIds.has(id));
    linhas.push({ id: chave, ids, name: nomeDaPessoa(c, ids), role: noTime ? "team" : "client" });
  }
  return linhas.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function nameOf(c: Contacts, id: string): string {
  return c.names.get(id) ?? id;
}

/** Swaps @id -> @você / @nome in the text (for what the AI reads). */
export function resolveMentions(text: string, c: Contacts): string {
  return text.replace(/@(\d{6,})/g, (_full, num: string) =>
    c.ownIds.has(num) ? "@você" : `@${c.names.get(num) ?? num}`,
  );
}

/**
 * Scans all groups and builds the contacts map: id->name, who is you
 * (fromMe) and who is on the team (config). Basis for role (me/team/client).
 */
let memo: { assinatura: string; valor: Contacts } | null = null;

/**
 * Snapshot of the files that go into the map (mtime and size of each one). Same
 * as the last build = nothing changed: the stored map is valid, without re-reading the chats.
 */
async function assinaturaDosArquivos(slugs: string[]): Promise<string> {
  const caminhos = [...slugs.map((s) => safeDataPath(s, "messages.jsonl")), CONTACTS_FILE, TEAM_FILE];
  const partes = await Promise.all(
    caminhos.map(async (c) => {
      try {
        const s = await stat(c);
        return `${c}:${s.mtimeMs}:${s.size}`;
      } catch {
        return `${c}:-`;
      }
    }),
  );
  return partes.join("|");
}

export async function buildContacts(): Promise<Contacts> {
  let slugs: string[] = [];
  try {
    slugs = (await readdir(DATA_DIR, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    /* no data yet */
  }

  // Whoever calls only reads the map: the same object may come back while the files do not change.
  const assinatura = await assinaturaDosArquivos(slugs);
  if (memo?.assinatura === assinatura) return memo.valor;

  const names = new Map<string, string>();
  const ownIds = new Set<string>();

  for (const slug of slugs) {
    let raw = "";
    try {
      raw = await readFile(safeDataPath(slug, "messages.jsonl"), "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const m = JSON.parse(trimmed) as {
          sender?: string;
          senderName?: string;
          fromMe?: boolean;
          groupJid?: string;
        };
        const jid = remetenteDaLinha(m) ?? "";
        // Ignores senders that fell onto the group jid (they are not people).
        if (jid.endsWith("@g.us")) continue;
        const num = numberFromJid(jid);
        if (!num) continue;
        // Real name takes priority over "Você"/number.
        if (m.senderName && m.senderName !== "Você") names.set(num, m.senderName);
        else if (!names.has(num)) names.set(num, m.senderName ?? num);
        if (m.fromMe) ownIds.add(num);
      } catch {
        /* linha corrompida */
      }
    }
  }

  // Enriches with the collector sidecar (real phone + better name).
  const sidecar = await readContactSidecar();
  // Sidecar names take priority (they come from WhatsApp name/notify/verifiedName).
  for (const [id, name] of sidecar.names) {
    if (name && name !== "Você") names.set(id, name);
    else if (!names.has(id)) names.set(id, name);
  }

  // Someone marked by a single id (the LID, for instance) is also on the team through the other.
  const teamIds = timeExpandido(sidecar, await readTeam());
  const valor: Contacts = {
    names,
    ownIds,
    teamIds,
    phones: sidecar.phones,
    lids: sidecar.lids,
    hasSidecar: sidecar.hasSidecar,
  };
  memo = { assinatura, valor };
  return valor;
}

/** Formats a BR phone (55 + area code + number) as +55 DD 9XXXX-XXXX; others come out with "+". */
export function formatPhoneBR(digits: string): string {
  const m = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  if (m) return `+55 ${m[1]} ${m[2]}-${m[3]}`;
  return `+${digits}`;
}

/** true if the text looks like a raw numeric id (LID/phone), not a name. */
function looksLikeRawId(s: string): boolean {
  return /^\d{6,}$/.test(s.trim());
}

/** true if the text serves as a display name (it is neither a placeholder nor an id). */
function isNomeLegivel(s: string | undefined | null): s is string {
  const t = s?.trim() ?? '';
  return t.length > 0 && t !== 'desconhecido' && !looksLikeRawId(t);
}

/**
 * Display name that NEVER leaks a raw id nor "desconhecido" to the UI:
 * readable senderName → name from the contacts index → formatted phone →
 * "Contato". Use in card, preview and sidebar.
 */
export function displayNameOf(c: Contacts, senderName: string, id: string): string {
  if (isNomeLegivel(senderName)) return senderName.trim();

  // The index is built from messages — it may be contaminated with the same
  // placeholder/raw id we are avoiding; validate before using.
  const known = c.names.get(id);
  if (isNomeLegivel(known)) return known;

  const phone = c.phones.get(id);
  if (phone) return formatPhoneBR(phone);
  // id that is already a plausible phone (not a LID): shows it formatted.
  if (looksLikeRawId(id) && !c.lids.has(id) && id.length >= 10 && id.length <= 15) {
    return formatPhoneBR(id);
  }
  return 'Contato';
}
