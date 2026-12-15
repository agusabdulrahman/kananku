import { NextResponse } from "next/server";
import { corpoJson, ErroApi, preflight, respostaOk, rota } from "@/lib/api-v1";
import { gravarDespacho, passadaValida, validarItem } from "@/lib/despacho-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Corpo {
  passada?: string;
  itens?: unknown[];
}

const MAX_ITENS = 60;

/**
 * Receives the decision items of a triage pass and writes the queue. Sending
 * to the operator and executing the commands are up to the collector (Despacho).
 *
 * Idempotent by `passada`: a workflow retry (or the panel restarted in the
 * middle) resends the same pass — gravarDespacho detects the existing file
 * and returns it without overwriting, so `enviadoEm`/`executadoEm` already
 * marked by the operator are not reset. `duplicado: true` signals this
 * to the caller (the workflow only logs; it is not an error).
 */
export const POST = rota("write", async ({ req }) => {
  const corpo = await corpoJson<Corpo>(req);
  const passada = corpo.passada?.trim() ?? "";
  if (!passadaValida(passada)) {
    throw new ErroApi("invalid_request", "passada deve ter o formato YYYY-MM-DDTHHmm");
  }
  if (!Array.isArray(corpo.itens)) throw new ErroApi("invalid_request", "itens deve ser lista");
  if (corpo.itens.length > MAX_ITENS) {
    throw new ErroApi("invalid_request", `no máximo ${MAX_ITENS} itens por passada`);
  }
  let itens: ReturnType<typeof validarItem>[];
  try {
    itens = corpo.itens.map(validarItem);
  } catch (e) {
    throw new ErroApi("invalid_request", e instanceof Error ? e.message : "item inválido");
  }
  const arquivo = await gravarDespacho(passada, itens);
  return respostaOk({
    passada,
    arquivo: `despacho/${passada}.json`,
    itens: arquivo.itens.length,
    duplicado: arquivo.jaExistia === true,
  });
});

export const OPTIONS = (req: Request): NextResponse => preflight(req);
