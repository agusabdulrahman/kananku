import { conversasDaRequisicao } from "@/lib/caixa-dados";
import { CommandPalette } from "../components/CommandPalette";
import { Trilho } from "../components/Trilho";

export const dynamic = "force-dynamic";

export default async function PainelLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const groups = await conversasDaRequisicao();
  const usuario = process.env.PANEL_USER?.trim() || "você";
  return (
    <>
      {/* Desktop: rail | content. Mobile: content on top, the rail becomes a bar at the bottom. */}
      <div className="relative flex h-dvh overflow-hidden max-[860px]:flex-col-reverse">
        <Trilho groups={groups} usuario={usuario} />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</main>
      </div>
      <CommandPalette groups={groups} />
    </>
  );
}
