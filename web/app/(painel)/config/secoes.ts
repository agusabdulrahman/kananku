import type { NomeIcone } from "@/app/components/ui";

export type IdSecao = "conexao" | "sincronizacao" | "grupos" | "radar" | "transcricao" | "time" | "apps";

/** Short state of a section, shown beside the name in the navigation ("21/201", "ligado"). */
export interface Resumo {
  texto: string;
  tom?: "ok" | "danger" | "accent";
}

export type AoResumir = (id: IdSecao, resumo: Resumo) => void;

/** Page order. The navigation groups by `grupo`, in the order the groups appear. */
export const SECOES: Array<{ id: IdSecao; rotulo: string; grupo: string; icone: NomeIcone }> = [
  { id: "conexao", rotulo: "Connection", grupo: "WhatsApp", icone: "phone" },
  { id: "sincronizacao", rotulo: "Sync", grupo: "WhatsApp", icone: "refresh" },
  { id: "grupos", rotulo: "Groups", grupo: "WhatsApp", icone: "users" },
  { id: "radar", rotulo: "Radar", grupo: "Alerts and audio", icone: "bell" },
  { id: "transcricao", rotulo: "Transcription", grupo: "Alerts and audio", icone: "mic" },
  { id: "time", rotulo: "My team", grupo: "People", icone: "user" },
  { id: "apps", rotulo: "AI apps", grupo: "People", icone: "link" },
];

/** Scroll margin of the cards: below the bar pinned to the top (and the section strip on mobile). */
export const ANCORA_CARD = "scroll-mt-8 max-[1020px]:scroll-mt-20";
