import { NovaConversa } from "./NovaConversa";

export const dynamic = "force-dynamic";

/** `?modo=contato` opens straight on Contato ("Contatos" item of the account menu and of ⌘K). */
export default async function NovoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  return <NovaConversa modo={sp.modo === "contato" ? "contato" : "grupo"} />;
}
