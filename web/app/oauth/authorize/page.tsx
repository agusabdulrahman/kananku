import type { Metadata } from "next";
import { ErroOAuth, validarAutorizacao } from "@/lib/oauth/core";
import { ehDono } from "@/lib/oauth/dono";
import { comEstado } from "@/lib/oauth/store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect to kananku" };

type Params = Record<string, string | string[] | undefined>;
const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function Moldura({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-5 py-10">
      <div className="w-full max-w-[420px] rounded-2xl border border-line bg-surface p-7 shadow-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-[9px] bg-ink">
            <span className="h-[3px] w-3.5 rounded-sm bg-on-ink" />
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-fg">kananku</span>
        </div>
        {children}
      </div>
    </main>
  );
}

/**
 * Consent screen of the remote MCP: an app (e.g.: claude.ai) asks to read
 * and, if the owner allows, send messages through this WhatsApp.
 */
export default async function AutorizarPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const pedido = {
    clientId: um(sp.client_id),
    redirectUri: um(sp.redirect_uri),
    desafio: um(sp.code_challenge),
    metodo: um(sp.code_challenge_method),
  };

  if (!(await ehDono())) {
    return (
      <Moldura>
        <p className="text-[14.5px] text-fg-dim">Only the owner of this panel can connect apps to it.</p>
      </Moldura>
    );
  }

  let nome: string;
  let destino: string;
  try {
    const cliente = await comEstado((e) => validarAutorizacao(e, pedido), false);
    nome = cliente.nome;
    destino = new URL(pedido.redirectUri).host;
  } catch (err) {
    return (
      <Moldura>
        <h1 className="text-[20px] font-medium text-fg">Could not connect</h1>
        <p className="mt-2 text-[14.5px] text-fg-dim">
          {err instanceof ErroOAuth ? err.descricao : "Invalid connection request."}
        </p>
      </Moldura>
    );
  }

  const escondidos = {
    client_id: pedido.clientId,
    redirect_uri: pedido.redirectUri,
    code_challenge: pedido.desafio,
    code_challenge_method: pedido.metodo,
    state: um(sp.state),
  };

  return (
    <Moldura>
      <h1 className="text-balance text-[22px] font-medium leading-tight text-fg">
        Connect <span className="font-semibold">{nome}</span> to this WhatsApp?
      </h1>
      <p className="mt-2 text-[14px] text-fg-dim">
        The app will use kananku's tools through this account. After you allow, you will return to{" "}
        <span className="font-medium text-fg">{destino}</span>.
      </p>
      <form method="post" action="/api/oauth/authorize" className="mt-6 space-y-3">
        {Object.entries(escondidos).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <fieldset className="space-y-2">
          <legend className="sr-only">What the app can do</legend>
          <label className="flex cursor-pointer gap-3 rounded-xl border border-line p-3.5 has-[:checked]:border-accent">
            <input type="radio" name="escopo" value="leitura" defaultChecked className="mt-1" />
            <span>
              <span className="block text-[14px] font-medium text-fg">Read-only</span>
              <span className="block text-[13px] text-fg-dim">Read conversations, search, summarize and view media.</span>
            </span>
          </label>
          <label className="flex cursor-pointer gap-3 rounded-xl border border-line p-3.5 has-[:checked]:border-accent">
            <input type="radio" name="escopo" value="envio" className="mt-1" />
            <span>
              <span className="block text-[14px] font-medium text-fg">Read and send</span>
              <span className="block text-[13px] text-fg-dim">
                Also reply and change chat state, always through the anti-flood limits and the text review.
              </span>
            </span>
          </label>
        </fieldset>
        <div className="flex gap-2 pt-2">
          <button
            type="submit"
            name="decisao"
            value="permitir"
            className="h-10 flex-1 rounded-xl bg-ink text-[14px] font-medium text-on-ink transition-opacity hover:opacity-90"
          >
            Allow
          </button>
          <button
            type="submit"
            name="decisao"
            value="negar"
            className="h-10 rounded-xl border border-line-2 px-4 text-[14px] text-fg transition-colors hover:bg-surface-2"
          >
            Deny
          </button>
        </div>
      </form>
      <p className="mt-4 text-[12.5px] text-fg-mute">You can disconnect at any time in Settings.</p>
    </Moldura>
  );
}
