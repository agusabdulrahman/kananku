"use client";

import { useEffect, useMemo, useState } from "react";
import type { ContactEntry } from "@/app/api/contacts/route";
import { pedirJson, mensagemDe } from "@/app/components/pedirJson";
import { BotaoConfirmar, Button, Toggle } from "@/app/components/ui";
import {
  DEFAULT_REPORT,
  type GroupReport,
  normalizePhone,
  REPORT_TIMEZONES,
  type ReportTimezone,
  TIMEZONE_LABELS,
} from "@/lib/report-config";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Daily AI report settings of one monitored group: on/off, send time and Indonesian time zone, weekdays and
 * the phone numbers that receive it. Edits stay local until "Save".
 */
type TestResult =
  | { status: "empty"; day: string }
  | { status: "preview"; day: string; text: string }
  | { status: "sent"; day: string; text: string; results: Array<{ phone: string; ok: boolean; error?: string }> };

export function ReportPanel({
  groupId,
  report,
  onSave,
}: {
  groupId: string;
  report?: GroupReport;
  onSave: (next: GroupReport) => Promise<void>;
}) {
  const saved = report ?? DEFAULT_REPORT;
  const [draft, setDraft] = useState<GroupReport>(saved);
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [contacts, setContacts] = useState<ContactEntry[] | null>(null);
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  // Follow the server state when it changes (after a save or reload).
  useEffect(() => setDraft(report ?? DEFAULT_REPORT), [report]);

  // Contacts of this account, loaded the first time the picker opens.
  useEffect(() => {
    if (!picking || contacts) return;
    pedirJson<ContactEntry[]>("/api/contacts").then(setContacts).catch(() => setContacts([]));
  }, [picking, contacts]);

  const nameOf = useMemo(() => new Map((contacts ?? []).map((c) => [c.number, c.name])), [contacts]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (contacts ?? [])
      .filter((c) => c.dmReady && !draft.recipients.includes(c.number))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.number.includes(q.replace(/\D/g, "") || "\u0000"))
      .slice(0, 8);
  }, [contacts, search, draft.recipients]);

  const dirty = JSON.stringify({ ...draft, lastSentDay: undefined }) !== JSON.stringify({ ...saved, lastSentDay: undefined });
  /** The test runs on the SAVED settings, so it needs a saved, enabled report with no pending edits. */
  const canTest = saved.enabled && !dirty;
  const canSave = dirty && (!draft.enabled || draft.recipients.length > 0);

  function addPhone() {
    if (!phone.trim()) return;
    const n = normalizePhone(phone);
    if (!n) return setPhoneError("Invalid number. Use 08123456789 or include the country code, e.g. 62812… (Indonesia).");
    setPhoneError(null);
    setPhone("");
    if (!draft.recipients.includes(n)) setDraft({ ...draft, recipients: [...draft.recipients, n] });
  }

  function toggleDay(d: number) {
    const days = draft.days.includes(d) ? draft.days.filter((x) => x !== d) : [...draft.days, d].sort();
    if (days.length > 0) setDraft({ ...draft, days });
  }

  /** Runs the report from the SAVED settings: preview only, or also send it to the recipients. */
  async function runTest(send: boolean) {
    setTesting(true);
    setTestError(null);
    try {
      setTest(await pedirJson<TestResult>("/api/reports/test", { corpo: { id: groupId, send } }));
    } catch (e) {
      setTest(null);
      setTestError(mensagemDe(e));
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-1 rounded-lg border border-line bg-elevated/40 p-3 text-[13px]">
      <label className="flex items-center justify-between gap-3">
        <span className="font-medium text-fg">Daily report</span>
        <Toggle size="sm" checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} aria-label="Send daily report" />
      </label>

      {draft.enabled && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="report-time" className="text-fg-faint">Send at</label>
            <input
              id="report-time"
              type="time"
              value={draft.time}
              onChange={(e) => e.target.value && setDraft({ ...draft, time: e.target.value })}
              className="focus-ring rounded-md border border-line bg-surface px-2 py-1 font-mono"
            />
            <select
              aria-label="Time zone"
              value={draft.timezone}
              onChange={(e) => setDraft({ ...draft, timezone: e.target.value as ReportTimezone })}
              className="focus-ring rounded-md border border-line bg-surface px-2 py-1"
            >
              {REPORT_TIMEZONES.map((z) => (
                <option key={z} value={z}>{TIMEZONE_LABELS[z]}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map((label, d) => (
              <button
                key={label}
                type="button"
                onClick={() => toggleDay(d)}
                aria-pressed={draft.days.includes(d)}
                className={`focus-ring rounded-md border px-2 py-1 text-[12px] ${
                  draft.days.includes(d) ? "border-accent bg-accent/10 text-fg" : "border-line text-fg-faint"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div>
            <p className="mb-1 text-fg-faint">Recipients</p>
            <ul className="mb-2 flex flex-wrap gap-1">
              {draft.recipients.map((r) => (
                <li key={r} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 font-mono text-[12px]">
                  {nameOf.get(r) ? `${nameOf.get(r)} · ` : ""}+{r}
                  <button
                    type="button"
                    aria-label={`Remove ${r}`}
                    onClick={() => setDraft({ ...draft, recipients: draft.recipients.filter((x) => x !== r) })}
                    className="focus-ring text-fg-faint hover:text-danger"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="mb-2">
              <Button size="sm" variant="subtle" onClick={() => setPicking(!picking)}>
                {picking ? "Close contacts" : "Pick from contacts"}
              </Button>
              {picking && (
                <div className="mt-2 rounded-md border border-line bg-surface p-2">
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name or number"
                    aria-label="Search contacts"
                    className="focus-ring mb-1 w-full rounded-md border border-line bg-surface px-2 py-1"
                  />
                  {contacts === null ? (
                    <p className="text-fg-faint">Loading contacts…</p>
                  ) : matches.length === 0 ? (
                    <p className="text-fg-faint">No matching contact with a known phone number.</p>
                  ) : (
                    <ul>
                      {matches.map((c) => (
                        <li key={c.number}>
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, recipients: [...draft.recipients, c.number] })}
                            className="focus-ring flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-elevated"
                          >
                            <span className="truncate">{c.name}</span>
                            <span className="font-mono text-[12px] text-fg-faint">+{c.number}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addPhone())}
                placeholder="08123456789 or 62812…"
                inputMode="tel"
                aria-label="Recipient phone number"
                className="focus-ring min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1 font-mono"
              />
              <Button size="sm" variant="subtle" onClick={addPhone}>Add</Button>
            </div>
            {phoneError && <p className="mt-1 text-danger">{phoneError}</p>}
            <p className="mt-1 text-fg-faint">A number starting with 0 is saved with 62 (Indonesia). For another country, type its code, e.g. +60….</p>
            {draft.recipients.length === 0 && <p className="mt-1 text-fg-faint">Add at least one number to enable the report.</p>}
          </div>

          <label className="flex items-center gap-2 text-fg-faint">
            <Toggle size="sm" checked={draft.skipIfEmpty} onChange={(skipIfEmpty) => setDraft({ ...draft, skipIfEmpty })} aria-label="Skip empty days" />
            Skip days with no messages
          </label>
        </div>
      )}

      {(draft.enabled || saved.enabled) && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="subtle" onClick={() => void runTest(false)} disabled={testing || !canTest}>
              {testing ? "Working…" : "Preview today's report"}
            </Button>
            <BotaoConfirmar
              variante="subtle"
              perigo={false}
              pergunta={`Send a test report to ${saved.recipients.length} recipient${saved.recipients.length === 1 ? "" : "s"} now?`}
              confirmar="Send test"
              disabled={testing || !canTest || saved.recipients.length === 0}
              aoConfirmar={() => runTest(true)}
            >
              Send test now
            </BotaoConfirmar>
          </div>
          {!canTest && <p className="mt-2 text-fg-faint">Save your changes to test the report. The test uses the saved settings.</p>}
          {testError && <p className="mt-2 text-danger">{testError}</p>}
          {test?.status === "empty" && <p className="mt-2 text-fg-faint">No messages yet today ({test.day}), so there is nothing to report.</p>}
          {test && test.status !== "empty" && (
            <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border border-line bg-surface p-2 text-[12.5px] text-fg">{test.text}</pre>
          )}
          {test?.status === "sent" && (
            <ul className="mt-2 space-y-0.5 text-[12.5px]">
              {test.results.map((r) => (
                <li key={r.phone} className={r.ok ? "text-fg-faint" : "text-danger"}>
                  +{r.phone}: {r.ok ? "sent" : r.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {dirty && (
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" variant="subtle" onClick={() => setDraft(saved)}>Discard</Button>
          <Button size="sm" onClick={() => void save()} disabled={!canSave || saving}>{saving ? "Saving…" : "Save"}</Button>
        </div>
      )}
    </div>
  );
}
