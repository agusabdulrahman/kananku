import { ehCaminhoDeMidia, slugDoCaminho } from "@/lib/caminho-midia";
import { atendenteDoPedido, ErroHttp, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { POST as transcreverDoDono } from "../../transcribe/route";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { slug?: string; mediaPath?: string };
    const slug = typeof body.slug === "string" ? body.slug : "";
    const mediaPath = typeof body.mediaPath === "string" ? body.mediaPath : "";
    exigirChat(a, slug);
    // The open conversation may show media from the DM sibling (phone × LID): valid if it is one of them.
    const slugDaMidia = ehCaminhoDeMidia(mediaPath) ? slugDoCaminho(mediaPath) : null;
    if (!slugDaMidia || !(await irmaosLiberados(a, slug)).includes(slugDaMidia)) throw new ErroHttp(404, "não encontrado");
    return transcreverDoDono(
      new Request(req.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: slugDaMidia, mediaPath }),
        // A client that gives up (closed the conversation) cancels the owner work too.
        signal: req.signal,
      }),
    );
  } catch (e) {
    return respostaDeErro(e);
  }
}
