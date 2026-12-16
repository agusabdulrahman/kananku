import { CabecalhoPagina } from "@/app/components/ui";
import { ConfigView } from "./ConfigView";

export const dynamic = "force-dynamic";

export default function ConfigPage() {
  return (
    <>
      <CabecalhoPagina
        variante="barra"
        titulo="Settings"
        subtitulo={<span className="max-[860px]:hidden">Connection, groups, alerts and transcription</span>}
      />
      <ConfigView />
    </>
  );
}
