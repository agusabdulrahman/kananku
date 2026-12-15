import { NextResponse } from "next/server";
import { credenciaisDoDono } from "@/lib/equipe/autenticar";
import { comCodigos, conferirCodigo } from "@/lib/equipe/codigo-email";
import { caminhoInterno } from "@/lib/equipe/destino-login";
import { ehEmailDoDono, emailValido, pedidoDoProprioSite } from "@/lib/equipe/login-externo";
import { chaveDeSessao, novaSessao } from "@/lib/equipe/sessao";
import { comCookieDeSessao, pausa } from "../../sessao";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAUSA_FALHA_MS = 800;
/** A single sentence for every failure: the response does not say whether there was a pending code. */
const FALHOU = "incorrect or expired code; check your email or request a new one";
const BLOQUEADO = "too many wrong attempts; sign in with Google or your password, or try again tomorrow";

/** Checks the email code and, if it matches, opens the owner session. */
export async function POST(req: Request) {
  if (!pedidoDoProprioSite(req.headers)) return NextResponse.json({ ok: false, error: "request refused" }, { status: 403 });
  const cred = credenciaisDoDono();
  const chave = chaveDeSessao();
  if (!cred || !chave) {
    return NextResponse.json({ ok: false, error: "email code sign-in is not configured on this panel" }, { status: 503 });
  }
  type Corpo = { email?: unknown; codigo?: unknown; next?: unknown } | null;
  let corpo: Corpo;
  try {
    corpo = (await req.json()) as Corpo;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid request body" }, { status: 400 });
  }
  const email = typeof corpo?.email === "string" ? corpo.email.trim().toLowerCase() : "";
  const codigo = typeof corpo?.codigo === "string" ? corpo.codigo : "";

  // Only the owner email reaches the code state: any other text is not even looked up
  // (and writes nothing), and whoever stopped being the owner cannot sign in with an old code.
  if (!emailValido(email) || !ehEmailDoDono(email)) {
    await pausa(PAUSA_FALHA_MS);
    return NextResponse.json({ ok: false, error: FALHOU }, { status: 401 });
  }
  const conferido = await comCodigos((estado) => {
    const r = conferirCodigo(estado, email, codigo, Date.now(), chave);
    return { estado: r.estado, resultado: r };
  });
  if (!conferido.ok) {
    await pausa(PAUSA_FALHA_MS);
    return NextResponse.json({ ok: false, error: conferido.motivo === "bloqueado" ? BLOQUEADO : FALHOU }, { status: 401 });
  }
  return comCookieDeSessao(
    NextResponse.json({ ok: true, destino: caminhoInterno(corpo?.next) }),
    novaSessao(cred.user, "dono", 0),
    chave,
  );
}
