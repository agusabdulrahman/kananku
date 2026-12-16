"use client";

import QRCode from "qrcode";
import { type ReactNode, useEffect, useState } from "react";
import { Badge, Card, Icone } from "@/app/components/ui";
import type { CollectorStatus } from "@/lib/config";
import { ANCORA_CARD, type AoResumir, type Resumo } from "./secoes";

type Conn = CollectorStatus["connection"];

/** Header badge, short navigation state and tone of each state. */
const ESTADOS: Record<Conn, { selo: string; curto: string; badge: "ok" | "accent" | "danger" | "neutral"; tom?: Resumo["tom"] }> = {
  open: { selo: "Connected", curto: "connected", badge: "ok", tom: "ok" },
  connecting: { selo: "Connecting", curto: "connecting", badge: "accent", tom: "accent" },
  qr: { selo: "Waiting for QR", curto: "QR", badge: "accent", tom: "accent" },
  close: { selo: "Disconnected", curto: "disconnected", badge: "danger", tom: "danger" },
  logged_out: { selo: "Session ended", curto: "session lost", badge: "danger", tom: "danger" },
  unknown: { selo: "No status", curto: "no status", badge: "neutral" },
  offline: { selo: "Collector offline", curto: "offline", badge: "neutral" },
};

function explicacao(conn: Conn, status: CollectorStatus | null): ReactNode {
  switch (conn) {
    case "open": {
      const n = status?.watchedCount ?? 0;
      return (
        <>
          Monitoring <span className="font-mono tabular-nums text-fg">{n}</span> {n === 1 ? "group" : "groups"}.
        </>
      );
    }
    case "connecting":
      return "Connecting to WhatsApp…";
    case "close":
      return "The connection dropped. While the collector is running, it tries to reconnect on its own.";
    case "logged_out":
      return "The session was ended on the phone. A new QR will show up here shortly so you can connect again.";
    case "unknown":
      return "The collector has not reported the connection status yet.";
    case "offline":
      return (
        <>
          The collector is not running. Start it with{" "}
          <code className="rounded-tag bg-elevated px-1.5 py-0.5 font-mono text-[12.5px] text-fg">npm run dev</code> in the project
          root.
        </>
      );
    default:
      return null;
  }
}

/** Collector connection to WhatsApp: live state (every 2.5 s) and the QR when pairing is needed. */
export function ConexaoCard({ aoResumir }: { aoResumir: AoResumir }) {
  const [status, setStatus] = useState<CollectorStatus | null>(null);

  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        const dados = (await res.json()) as CollectorStatus;
        if (vivo) setStatus(dados);
      } catch {
        /* the collector may be down: keeps showing the last state */
      }
    };
    void ler();
    const id = setInterval(ler, 2500);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, []);

  const conn = status?.connection ?? "offline";
  const estado = ESTADOS[conn];

  useEffect(() => {
    aoResumir("conexao", { texto: estado.curto, tom: estado.tom });
  }, [aoResumir, estado]);

  return (
    <Card
      id="conexao"
      largura="inteiro"
      className={ANCORA_CARD}
      titulo="WhatsApp connection"
      icone={<Icone nome="phone" />}
      acoes={
        <Badge variant={estado.badge} dot>
          {estado.selo}
        </Badge>
      }
    >
      {conn === "qr" && status?.qr ? (
        <Pareamento qr={status.qr} />
      ) : (
        <p className="text-[13.5px] leading-relaxed text-fg-dim">{explicacao(conn, status)}</p>
      )}
    </Card>
  );
}

const PASSOS = [
  "On your phone, open WhatsApp.",
  "Tap Linked devices › Link a device.",
  "Point the camera at this code.",
];

function Pareamento({ qr }: { qr: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(qr, { width: 232, margin: 2 })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [qr]);

  return (
    <div className="flex flex-wrap items-start gap-x-8 gap-y-5">
      <div className="grid h-[232px] w-[232px] shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-surface-2">
        {src ? (
          // biome-ignore lint/performance/noImgElement: local data URL, next/image does not fit
          <img src={src} alt="QR code to connect WhatsApp" width={232} height={232} />
        ) : (
          <span className="text-[12.5px] text-fg-faint">Generating QR…</span>
        )}
      </div>
      <div className="min-w-[220px] flex-1">
        <ol className="flex flex-col gap-3">
          {PASSOS.map((passo, i) => (
            <li key={passo} className="flex items-start gap-3 text-[13.5px] text-fg">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-elevated font-mono text-[12px] text-fg-dim">
                {i + 1}
              </span>
              <span className="pt-0.5">{passo}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 max-w-[52ch] text-[12.5px] leading-relaxed text-fg-faint">
          Use the phone of the number this panel serves. The code renews itself; keep this screen open until it shows
          Connected.
        </p>
      </div>
    </div>
  );
}
