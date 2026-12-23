import type { RoomPool, RoomDraft } from "./room-draft";
import type { RoomMap } from "./room-map";
import type { RoomNotes } from "./room-notes";

export type RoomPerson = { id: string; name: string; avatar: string | null; captain: boolean; heroes: number[] };
export type RoomContext = {
  key: string;
  label: string;
  kind: "general" | "match" | "scrim";
  href: string | null;
  opponent: string | null;
  games: { id: string; label: string; href: string }[];
};
export type RoomContent = { pool: RoomPool; draft: RoomDraft; map: RoomMap; notes: RoomNotes };
export type RoomSection = keyof RoomContent;
export type RoomEdit = { revision: string; editor: string | null; at: string | null };
export type RoomEdits = Record<RoomSection, RoomEdit>;
export type RoomSnapshot = {
  context: RoomContext;
  content: RoomContent;
  edits: RoomEdits;
};
export type RoomResult<T> = { ok: true; data: T } | { ok: false; reason: "conflict" | "denied" | "invalid" | "busy"; error: string };
export const roomSections = ["pool", "draft", "map", "notes"] as const;
export const sectionName = { pool: "Hero pools", draft: "Draft board", map: "Tactical map", notes: "Team notebook" };
export const roomId = /^[a-zA-Z0-9_-]{1,128}$/;
export const roomScope = /^(general|(?:match|scrim)-[a-zA-Z0-9_-]{1,128})$/;
export function roomPath(teamId: string, scope = "general", section?: RoomSection) {
  const params = new URLSearchParams();
  if (scope !== "general") params.set("plan", scope);
  if (section) params.set("tab", section);
  return "/teams/" + encodeURIComponent(teamId) + "/room" + (params.size ? "?" + params : "");
}

export function roomCursor(edits: RoomEdits, context: RoomContext) {
  return JSON.stringify([context.key, context.label, context.games.map(g => g.id), ...roomSections.map(k => edits[k].revision)]);
}
