import { NextResponse } from "next/server";
import { credenciaisDoDono } from "@/lib/equipe/autenticar";
import { comCodigos, configDoEnvio, emailDoCodigo, enviarPeloResend, novoCodigo, registrarCodigo } from "@/lib/equipe/codigo-email";
import { ehEmailDoDono, emailsDoDono, emailValido, pedidoDoProprioSite } from "@/lib/equipe/login-externo";
import { chaveDeSessao } from "@/lib/equipe/sessao";
import { pausa } from "../sessao";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Requests a code by email. The response is the same for an email with and without access
 * (with the same delay), so the screen does not reveal who can sign in.
 */
export async function POST(req: Request) {
  if (!pedidoDoProprioSite(req.headers)) return NextResponse.json({ ok: false, error: "request refused" }, { status: 403 });
  const envio = configDoEnvio();
  const chave = chaveDeSessao();
  if (!envio || !credenciaisDoDono() || !chave || emailsDoDono().length === 0) {
    return NextResponse.json({ ok: false, error: "email code sign-in is not configured on this panel" }, { status: 503 });
  }
  type Corpo = { email?: unknown } | null;
  let corpo: Corpo;
  try {
    corpo = (await req.json()) as Corpo;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid request body" }, { status: 400 });
  }
  const email = typeof corpo?.email === "string" ? corpo.email.trim().toLowerCase() : "";
  if (!emailValido(email)) return NextResponse.json({ ok: false, error: "enter a valid email address" }, { status: 400 });

  if (!ehEmailDoDono(email)) {
    await pausa(700 + Math.floor(Math.random() * 400));
    return NextResponse.json({ ok: true });
  }

  const codigo = novoCodigo();
  const registrado = await comCodigos((estado) => {
    const r = registrarCodigo(estado, email, codigo, Date.now(), chave);
    return { estado: r.estado, resultado: r };
  });
  if (!registrado.ok) {
    const error =
      registrado.motivo === "bloqueado"
        ? "too many wrong attempts with this email; sign in with Google or with the password, or try again tomorrow"
        : "too many codes requested; wait a few minutes and try again";
    return NextResponse.json({ ok: false, error }, { status: 429 });
  }
  if (!(await enviarPeloResend(emailDoCodigo(codigo, envio.remetente, email), envio.apiKey))) {
    return NextResponse.json({ ok: false, error: "could not send the email right now; please try again" }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
