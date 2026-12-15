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
  { id: "conexao", rotulo: "Conexão", grupo: "WhatsApp", icone: "phone" },
  { id: "sincronizacao", rotulo: "Sincronização", grupo: "WhatsApp", icone: "refresh" },
  { id: "grupos", rotulo: "Grupos", grupo: "WhatsApp", icone: "users" },
  { id: "radar", rotulo: "Radar", grupo: "Avisos e áudio", icone: "bell" },
  { id: "transcricao", rotulo: "Transcrição", grupo: "Avisos e áudio", icone: "mic" },
  { id: "time", rotulo: "Meu time", grupo: "Pessoas", icone: "user" },
  { id: "apps", rotulo: "Apps de IA", grupo: "Pessoas", icone: "link" },
];

/** Scroll margin of the cards: below the bar pinned to the top (and the section strip on mobile). */
export const ANCORA_CARD = "scroll-mt-8 max-[1020px]:scroll-mt-20";
