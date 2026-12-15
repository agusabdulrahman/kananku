import type { Comando } from "@/lib/equipe/admin";
import type { UsuarioPublico } from "@/lib/equipe/usuarios";

export interface ChatLiberavel {
  slug: string;
  nome: string;
  etiquetas: string[];
}

export interface DadosEquipe {
  usuarios: UsuarioPublico[];
  chats: ChatLiberavel[];
}

/** Runs a command of the team screen; returns the response or null if it failed (the error was already announced). */
export type RodarComando = (c: Comando) => Promise<{ senhaGerada?: string } | null>;

export type { Comando, UsuarioPublico };
