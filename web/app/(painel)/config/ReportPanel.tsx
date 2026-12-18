"use client";

import { useEffect, useState } from "react";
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
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  // Follow the server state when it changes (after a save or reload).
  useEffect(() => setDraft(report ?? DEFAULT_REPORT), [report]);

  const dirty = JSON.stringify({ ...draft, lastSentDay: undefined }) !== JSON.stringify({ ...saved, lastSentDay: undefined });
  const canSave = dirty && (!draft.enabled || draft.recipients.length > 0);

  function addPhone() {
    const n = normalizePhone(phone);
    if (!n) return setPhoneError("Use digits with country code, e.g. 5511999990000");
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
    <div className="mb-3 ml-10 rounded-lg border border-line bg-elevated/40 p-3 text-[13px]">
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
                  +{r}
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
            <div className="flex gap-2">
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addPhone())}
                placeholder="5511999990000"
                inputMode="tel"
                aria-label="Recipient phone number"
                className="focus-ring min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1 font-mono"
              />
              <Button size="sm" variant="subtle" onClick={addPhone}>Add</Button>
            </div>
            {phoneError && <p className="mt-1 text-danger">{phoneError}</p>}
            {draft.recipients.length === 0 && <p className="mt-1 text-fg-faint">Add at least one number to enable the report.</p>}
          </div>

          <label className="flex items-center gap-2 text-fg-faint">
            <Toggle size="sm" checked={draft.skipIfEmpty} onChange={(skipIfEmpty) => setDraft({ ...draft, skipIfEmpty })} aria-label="Skip empty days" />
            Skip days with no messages
          </label>
        </div>
      )}

      {saved.enabled && !dirty && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="subtle" onClick={() => void runTest(false)} disabled={testing}>
              {testing ? "Working…" : "Preview today's report"}
            </Button>
            <BotaoConfirmar
              variante="subtle"
              perigo={false}
              pergunta={`Send a test report to ${saved.recipients.length} recipient${saved.recipients.length === 1 ? "" : "s"} now?`}
              confirmar="Send test"
              disabled={testing || saved.recipients.length === 0}
              aoConfirmar={() => runTest(true)}
            >
              Send test now
            </BotaoConfirmar>
          </div>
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
