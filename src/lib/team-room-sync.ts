import { roomSections, type RoomContent, type RoomEdit, type RoomSection, type RoomSnapshot } from "./team-room";

import { combineRoomEdits, sameContent } from "./team-room-merge";

// Keep edits in memory only. A save can finish after the next keystroke,
// and an incoming version may only replace a clean section.
type Change = { body: RoomContent[RoomSection]; base: string; original: RoomContent[RoomSection]; error?: string };
export type RoomState = {
  remote: RoomSnapshot;
  local: Partial<Record<RoomSection, Change>>;
};
export type WorkspaceEvent =
  | { type: "sync"; remote: RoomSnapshot }
  | { type: "change"; section: RoomSection; body: Change["body"] }
  | { type: "saved"; section: RoomSection; body: Change["body"]; edit: RoomEdit }
  | { type: "error"; section: RoomSection; message: string }
  | { type: "retry" | "discard" | "combine"; section: RoomSection; revision: string };

export function conflicts(state: RoomState, key: RoomSection) {
  const change = state.local[key];
  return !!change && change.base !== state.remote.edits[key].revision;
}

export function combinedEdit(state: RoomState, section: RoomSection) {
  const change = state.local[section];
  if (!change || !conflicts(state, section)) return null;
  // The section key determines the shape of all three versions.
  const versions = [section, change.original, change.body, state.remote.content[section]] as Parameters<typeof combineRoomEdits>;
  return combineRoomEdits(...versions);
}

export function workspace(state: RoomState, event: WorkspaceEvent): RoomState {
  const local = { ...state.local };
  const { remote } = state;
  if (event.type === "sync") {
    for (const k of roomSections) {
      if (local[k] && sameContent(local[k].body, event.remote.content[k])) delete local[k];
    }
    return { remote: event.remote, local };
  }
  const k = event.section;
  const change = local[k];
  if ("revision" in event && event.revision !== remote.edits[k].revision) return state;
  switch (event.type) {
    case "change":
      local[k] = {
        base: change?.base ?? remote.edits[k].revision,
        original: change?.original ?? remote.content[k], body: event.body,
      };
      break;
    case "saved":
      if (change && !sameContent(change.body, event.body)) {
        local[k] = { ...change, base: event.edit.revision, original: event.body };
      } else {
        delete local[k];
      }
      return {
        remote: {
          ...remote,
          content: { ...remote.content, [k]: event.body },
          edits: { ...remote.edits, [k]: event.edit },
        },
        local,
      };
    case "discard":
      delete local[k];
      break;
    case "combine":
    case "retry": {
      const body = event.type === "combine" ? combinedEdit(state, k) : change?.body;
      if (!body) return state;
      if (sameContent(body, remote.content[k])) delete local[k];
      else local[k] = { body, base: event.revision, original: remote.content[k] };
      break;
    }
    case "error":
      if (change) local[k] = { ...change, error: event.message };
      break;
  }
  return { remote, local };
}

export function roomValue<K extends RoomSection>(state: RoomState, key: K): RoomContent[K] {
  return (state.local[key]?.body ?? state.remote.content[key]) as RoomContent[K];
}
