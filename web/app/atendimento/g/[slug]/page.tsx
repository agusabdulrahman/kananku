import { notFound } from "next/navigation";
import { GroupWorkspace } from "@/app/components/GroupWorkspace";
import { conversationName, readGroupRecords } from "@/lib/data";
import { fundirMensagens } from "@/lib/dm-irmaos";
import { irmaosLiberados } from "@/lib/equipe/acesso";
import { janelaDaConversa, totalDaConversa } from "@/lib/equipe/conversa";
import { listaDaPagina, paginaDoAtendente } from "@/lib/equipe/pagina";
import { dadosDoPainel } from "@/lib/painel-cliente";

export const dynamic = "force-dynamic";

/** Team conversation: the client panel shows only people and media (no notes, contract or copilot). */
export default async function AtendimentoChat({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await paginaDoAtendente();
  if (!p || !p.a.chats.has(slug)) notFound();
  const irmaos = await irmaosLiberados(p.a, slug);
  // The list comes from the same cache as the layout render: no listGroups again.
  const [messages, total, lista, listas] = await Promise.all([
    janelaDaConversa(irmaos, { limit: 150 }),
    totalDaConversa(irmaos),
    listaDaPagina(),
    Promise.all(irmaos.map((s) => readGroupRecords(s))),
  ]);
  const fallback = conversationName(slug, messages.at(-1)?.group ?? slug, messages);
  const canonico = p.canonicoDe(slug);
  const item = lista?.find((x) => x.slug === canonico);
  const groupName = item?.name ?? fallback;
  const painel = await dadosDoPainel(
    { slug, nome: groupName, avatarPath: item?.avatarPath ?? null, registros: fundirMensagens(listas) },
    null,
  );
  return <GroupWorkspace key={slug} slug={slug} groupName={groupName} messages={messages} total={total} painel={painel} agora={Date.now()} />;
}
