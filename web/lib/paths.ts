import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';

/**
 * Root of the collected data. The panel runs in `web/`, so by default it points
 * to `../data` (the folder the collector writes). Override via WAC_DATA_DIR.
 */
export const DATA_DIR = process.env.WAC_DATA_DIR
  ? resolve(process.env.WAC_DATA_DIR)
  : resolve(process.cwd(), '..', 'data');

/** Groups file of the collector (the same one the collector reads/writes). */
export const GROUPS_CONFIG = process.env.WAC_GROUPS_CONFIG
  ? resolve(process.env.WAC_GROUPS_CONFIG)
  : resolve(process.cwd(), '..', 'groups.config.json');

/** State published by the collector (connection + QR). */
export const STATUS_FILE = join(DATA_DIR, '.collector-status.json');

/** Panel preferences (transcription model/language). */
export const SETTINGS_FILE = join(DATA_DIR, '.panel-settings.json');

/**
 * Volatile presence sidecar written by the collector (CURRENT state per conversation:
 * typing/online/last seen). Optional: if it does not exist, the panel does not
 * show presence. The collector overwrites; the panel only reads.
 */
export const PRESENCE_FILE = join(DATA_DIR, '.presence.json');

/** Tags per group (jid -> string[]). Panel file; the collector does not touch it. */
export const TAGS_FILE = join(DATA_DIR, '.group-tags.json');

/** Control API of the collector (message sending), on 127.0.0.1. */
export const CONTROL_URL = `http://127.0.0.1:${process.env.WAC_CONTROL_PORT ?? '4310'}`;

/** Ids (LID/number) marked as "my team". Panel file. */
export const TEAM_FILE = join(DATA_DIR, '.team.json');

/**
 * LID↔phone↔name contacts map written by the collector. Optional: if it does not
 * exist (old collector), the panel falls back to the previous behavior.
 */
export const CONTACTS_FILE = join(DATA_DIR, '.contacts.json');

/**
 * Chat state (pinned/muted/archived/markedAsUnread) written by the collector.
 * Optional: if it does not exist (old collector or never received chats.upsert), the
 * panel treats all conversations as active/not pinned.
 */
export const CHATS_FILE = join(DATA_DIR, '.chats.json');

/**
 * Joins paths inside DATA_DIR blocking path traversal (../).
 * Every panel file read/write goes through here.
 */
export function safeDataPath(...parts: string[]): string {
  const full = resolve(DATA_DIR, ...parts);
  if (full !== DATA_DIR && !full.startsWith(DATA_DIR + sep)) {
    throw new Error('Caminho fora de DATA_DIR bloqueado');
  }
  return full;
}

/** PATH extended so spawn finds mlx_whisper (~/.local/bin, homebrew). */
export function binPath(): string {
  const extra = [`${homedir()}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin'];
  return [...extra, process.env.PATH ?? ''].join(sep === '\\' ? ';' : ':');
}
