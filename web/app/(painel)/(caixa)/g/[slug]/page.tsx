import { GroupWorkspace } from "@/app/components/GroupWorkspace";
import { conversasDaRequisicao } from "@/lib/caixa-dados";
import { conversationName, readGroupMessages, readGroupRecords } from "@/lib/data";
import { dadosDoPainel } from "@/lib/painel-cliente";
import { readTriage } from "@/lib/triage";

export const dynamic = "force-dynamic";

export default async function GroupPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // Window like WhatsApp: only the last 150 go in the HTML, the rest paginates on
  // demand. The whole records (cached) feed the client panel.
  const [messages, registros, groups, triage] = await Promise.all([
    readGroupMessages(slug, { limit: 150 }),
    readGroupRecords(slug),
    conversasDaRequisicao(),
    readTriage(),
  ]);
  // A direct conversation shows the contact name (from received messages), not the number.
  const groupName = conversationName(slug, messages.at(-1)?.group ?? slug, messages);
  const g = groups.find((x) => x.slug === slug);
  const painel = await dadosDoPainel(
    { slug, nome: g?.name ?? groupName, avatarPath: g?.avatarPath ?? null, registros },
    triage,
  );

  return (
    <GroupWorkspace
      key={slug}
      slug={slug}
      groupName={g?.name ?? groupName}
      messages={messages}
      total={registros.length}
      painel={painel}
      agora={Date.now()}
      donoLogin={process.env.PANEL_USER?.trim() || null}
    />
  );
}
