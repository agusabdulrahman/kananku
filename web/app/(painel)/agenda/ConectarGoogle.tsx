"use client";

import { useEffect, useState } from "react";
import { CabecalhoPagina, Card } from "@/app/components/ui";
import { IcCalendario } from "./icones";

/** Before connecting: the setup steps (no credential) or the connect button. */
export function ConectarGoogle({ configurado, aviso }: { configurado: boolean; aviso: string | null }) {
  const [origem, setOrigem] = useState("");
  useEffect(() => setOrigem(window.location.origin), []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CabecalhoPagina
        variante="barra"
        titulo="Agenda"
        subtitulo={configurado ? "Google Calendar disconnected" : "Google Calendar not set up yet"}
      />
      <div className="grid flex-1 place-items-center overflow-y-auto bg-bg p-8 max-[860px]:p-4">
        <Card
          titulo={configurado ? "Connect Google Calendar" : "Set up Google Calendar"}
          icone={<IcCalendario />}
          className="w-full max-w-[480px]"
        >
          {aviso && (
            <p role="alert" className="mb-3 rounded-control bg-danger-bg px-3 py-2 text-[13px] text-danger">
              {aviso}
            </p>
          )}
          {configurado ? (
            <>
              <p className="mb-4 text-[14px] leading-relaxed text-fg-dim">
                Connect your Google account once. The week with your calendars shows up here, you can create and
                edit events, and the AI can schedule meetings.
              </p>
              <a
                href="/api/google/conectar"
                className="inline-flex h-8 items-center gap-1.5 rounded-control border border-ink bg-ink px-3 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-[860px]:h-10"
              >
                Connect Google
              </a>
            </>
          ) : (
            <>
              <p className="mb-3 text-[14px] leading-relaxed text-fg-dim">
                The calendar uses your Google account through the server. To turn it on, you still need to create access in Google Cloud:
              </p>
              <ol className="list-decimal space-y-2 pl-5 text-[13.5px] leading-relaxed text-fg-dim marker:font-mono marker:text-fg-faint">
                <li>
                  In Google Cloud, create a project and enable the <b className="font-medium text-fg">Google Calendar API</b>.
                </li>
                <li>
                  On the OAuth consent screen (External), publish the app as{" "}
                  <b className="font-medium text-fg">In production</b>. In “Testing” the connection drops every 7 days.
                </li>
                <li>
                  Create an <b className="font-medium text-fg">OAuth client ID</b> of type Web application with this
                  redirect URI:{" "}
                  <code className="break-all rounded-[4px] bg-surface-2 px-1 font-mono text-[12.5px] text-fg">
                    {origem}/api/google/callback
                  </code>
                </li>
                <li>
                  In the hosting service, set{" "}
                  <code className="rounded-[4px] bg-surface-2 px-1 font-mono text-[12.5px] text-fg">GOOGLE_CLIENT_ID</code> and{" "}
                  <code className="rounded-[4px] bg-surface-2 px-1 font-mono text-[12.5px] text-fg">GOOGLE_CLIENT_SECRET</code> and
                  deploy again.
                </li>
              </ol>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
