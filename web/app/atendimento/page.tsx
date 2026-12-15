import { notFound } from "next/navigation";
import { CentroVazio } from "@/app/components/caixa/CentroVazio";
import { paginaDoAtendente } from "@/lib/equipe/pagina";

export const dynamic = "force-dynamic";

/** Team Inbox with no open conversation: the queue (in the layout) and the center prompting to pick one. */
export default async function AtendimentoInicio() {
  const p = await paginaDoAtendente();
  if (!p) notFound();
  return <CentroVazio />;
}
