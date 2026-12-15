import { Caixa } from "@/app/components/caixa/Caixa";
import { filaDoDono } from "@/lib/caixa-dados";

export const dynamic = "force-dynamic";

/** The Inbox queue lives in the layout: /inbox and /g/[slug] share the same column. */
export default async function CaixaLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <Caixa dados={await filaDoDono()}>{children}</Caixa>;
}
