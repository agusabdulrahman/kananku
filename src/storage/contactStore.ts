import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * LID↔phone↔name contact map, persisted as a JSON sidecar in
 * `<DATA_DIR>/.contacts.json`. Solves the problem of contacts derived from
 * a group whose `id` is a LID (`<num>@lid`, privacy ID) and not the phone.
 *
 * The map is keyed by the JID "user-part" (the piece before the `@`, without the
 * device suffix `:NN`), because that is how the panel keys contacts
 * (see `web/lib/contacts.ts#numberFromJid`). Both the LID user-part and the
 * phone one point to the SAME enriched entry, so the panel resolves
 * name+phone from either of them.
 */

/** A resolved contact entry. Optional fields = not known yet. */
export interface ContactEntry {
  /** user-part of the real phone (digits only), when known. */
  phone?: string;
  /** user-part of the LID (`<num>` of `<num>@lid`), when known. */
  lid?: string;
  /** Best known name (saved name > notify/pushName). */
  name?: string;
}

/** Format of the `.contacts.json` file. */
export interface ContactSidecar {
  version: 1;
  updatedAt: string;
  /** user-part (LID ou telefone) -> entrada. Chaves duplicadas apontam p/ a mesma info. */
  contacts: Record<string, ContactEntry>;
}

const SIDECAR_NAME = '.contacts.json';

/** user-part of a jid: `250...@lid` -> `250...`, `55..:12@s..` -> `55..`. */
function userPart(jid: string): string {
  return (jid.split('@')[0] ?? '').split(':')[0] ?? '';
}

/** True if the jid is a LID (`@lid`). */
function isLid(jid: string): boolean {
  return jid.endsWith('@lid');
}

/** True if the jid is a real phone (`@s.whatsapp.net`). */
function isPhone(jid: string): boolean {
  return jid.endsWith('@s.whatsapp.net');
}

/**
 * Accumulates the contact map in memory and persists it atomically to disk.
 * Fault tolerant: nothing here may take the collector down; errors are swallowed
 * by the caller (fire-and-forget). The sidecar is 100% optional for the panel.
 */
export class ContactStore {
  private readonly path: string;
  /** Canonical key of a person (we prefer the phone; otherwise the LID). */
  private readonly people = new Map<string, ContactEntry>();
  /** Alias user-part (lid OR phone) -> canonical key. */
  private readonly aliasToKey = new Map<string, string>();
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dataDir: string) {
    this.path = join(dataDir, SIDECAR_NAME);
  }

  /** Loads the existing sidecar (if any) so nothing already known is lost. */
  async load(): Promise<void> {
    try {
      const raw = await readFile(this.path, 'utf8');
      const data = JSON.parse(raw) as ContactSidecar;
      if (data?.contacts) {
        for (const [, entry] of Object.entries(data.contacts)) {
          this.merge({ phone: entry.phone, lid: entry.lid, name: entry.name });
        }
      }
    } catch {
      // No sidecar yet (new collector): starts empty.
    }
  }

  /**
   * Merges a contact observation. Accepts any combination of
   * lid/phone/name; links the aliases and merges with what is already known.
   */
  merge(obs: { lid?: string; phone?: string; name?: string }): void {
    const lid = obs.lid?.trim() || undefined;
    const phone = obs.phone?.trim() || undefined;
    const name = obs.name?.trim() || undefined;
    if (!lid && !phone) return;

    // Finds an already existing canonical key by any alias.
    const existingKey =
      (phone && this.aliasToKey.get(phone)) || (lid && this.aliasToKey.get(lid)) || undefined;
    // We prefer the phone as the canonical key; otherwise the LID.
    const key = existingKey ?? phone ?? (lid as string);

    const entry: ContactEntry = this.people.get(key) ?? {};
    if (phone) entry.phone = phone;
    if (lid) entry.lid = lid;
    // Name is adopted when there was none, or when the new one is "meaningful"
    // (a real pushName/notify) and the current one was just a number/placeholder.
    if (name && (!entry.name || (isMeaningfulName(name) && !isMeaningfulName(entry.name)))) {
      entry.name = name;
    }
    this.people.set(key, entry);

    // (Re)links aliases to the canonical key.
    if (phone) this.aliasToKey.set(phone, key);
    if (lid) this.aliasToKey.set(lid, key);
    // If the canonical key migrated (e.g. we discovered the phone of a previously LID-only contact),
    // reaponta a entrada antiga.
    if (existingKey && existingKey !== key) {
      const old = this.people.get(existingKey);
      if (old) {
        if (old.phone && !entry.phone) entry.phone = old.phone;
        if (old.lid && !entry.lid) entry.lid = old.lid;
        if (old.name && !entry.name) entry.name = old.name;
        this.people.delete(existingKey);
      }
    }
    this.scheduleFlush();
  }

  /**
   * Accepts a Baileys Contact (which may carry id, lid, phoneNumber, name,
   * notify, verifiedName) and normalizes it into an observation.
   */
  mergeContact(c: {
    id?: string;
    lid?: string;
    phoneNumber?: string;
    name?: string;
    notify?: string;
    verifiedName?: string;
  }): void {
    let lid = c.lid && isLid(c.lid) ? userPart(c.lid) : undefined;
    let phone = c.phoneNumber && isPhone(c.phoneNumber) ? userPart(c.phoneNumber) : undefined;
    // O `id` pode ser LID ou telefone — classifica pelo sufixo.
    if (c.id) {
      if (isLid(c.id) && !lid) lid = userPart(c.id);
      else if (isPhone(c.id) && !phone) phone = userPart(c.id);
    }
    const name = c.name?.trim() || c.verifiedName?.trim() || c.notify?.trim() || undefined;
    this.merge({ lid, phone, name });
  }

  /** Explicitly links a LID to a phone (coming from lid-mapping). */
  mergeLidPn(lidJidOrNum: string, pnJidOrNum: string): void {
    const lid = userPart(lidJidOrNum);
    const phone = userPart(pnJidOrNum);
    if (!lid || !phone) return;
    this.merge({ lid, phone });
  }

  /** LID user-parts of contacts whose phone has not been resolved yet. */
  /** Known real phone of a user-part (LID or phone), or null. */
  phoneOf(userPart: string): string | null {
    const key = this.aliasToKey.get(userPart);
    const entry = key ? this.people.get(key) : undefined;
    return entry?.phone ?? null;
  }

  lidsWithoutPhone(): string[] {
    const out: string[] = [];
    for (const entry of this.people.values()) {
      if (entry.lid && !entry.phone) out.push(entry.lid);
    }
    return out;
  }

  /** Serializable snapshot (with keys duplicated per alias for the panel). */
  snapshot(): ContactSidecar {
    const contacts: Record<string, ContactEntry> = {};
    for (const entry of this.people.values()) {
      const out: ContactEntry = {};
      if (entry.phone) out.phone = entry.phone;
      if (entry.lid) out.lid = entry.lid;
      if (entry.name) out.name = entry.name;
      // Indexa por telefone E por LID (ambas user-parts resolvem a mesma info).
      if (entry.phone) contacts[entry.phone] = out;
      if (entry.lid) contacts[entry.lid] = out;
    }
    return { version: 1, updatedAt: new Date().toISOString(), contacts };
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    // Debounce: batches bursts of updates (e.g. bulk contacts.upsert).
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 500);
  }

  /** Writes the sidecar atomically (tmp + rename) if there are changes. */
  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify(this.snapshot(), null, 2)}\n`, 'utf8');
      await rename(tmp, this.path);
    } catch {
      // A write failure must not take the collector down; it retries on the next flush.
      this.dirty = true;
    }
  }
}

/** A name is "meaningful" if it is not just digits/JID (e.g. a real pushName). */
function isMeaningfulName(name: string): boolean {
  return !/^\d+$/.test(name) && name !== 'Você';
}
