import { buildClientes } from "@/lib/clientes";
import { readKanban } from "@/lib/kanban-store";
import { ClientesView } from "./ClientesView";

export const dynamic = "force-dynamic";

export default async function ClientesPage() {
  const [linhas, kanban] = await Promise.all([buildClientes(), readKanban()]);
  // The server clock applies to the whole screen: the HTML and hydration show the same dates.
  return <ClientesView linhas={linhas} kanban={kanban} agoraMs={Date.now()} />;
}
