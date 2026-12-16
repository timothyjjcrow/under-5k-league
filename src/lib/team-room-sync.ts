import { roomSections, type RoomContent, type RoomEdit, type RoomSection, type RoomSnapshot } from "./team-room";

// Keep edits in memory only. A save can finish after the next keystroke,
// and an incoming version may only replace a clean section.
type Change = { body: RoomContent[RoomSection]; base: string; error?: string };
export type RoomState = {
  remote: RoomSnapshot;
  local: Partial<Record<RoomSection, Change>>;
};
export type WorkspaceEvent =
  | { type: "sync"; remote: RoomSnapshot }
  | { type: "change"; section: RoomSection; body: Change["body"] }
  | { type: "saved"; section: RoomSection; body: Change["body"]; edit: RoomEdit }
  | { type: "error"; section: RoomSection; message: string }
  | { type: "retry" | "discard"; section: RoomSection };

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function conflicts(state: RoomState, key: RoomSection) {
  const change = state.local[key];
  return !!change && change.base !== state.remote.edits[key].revision;
}

export function workspace(state: RoomState, event: WorkspaceEvent): RoomState {
  const local = { ...state.local };
  const { remote } = state;
  if (event.type === "sync") {
    for (const k of roomSections) {
      if (local[k] && same(local[k].body, event.remote.content[k])) delete local[k];
    }
    return { remote: event.remote, local };
  }
  const k = event.section;
  const change = local[k];
  switch (event.type) {
    case "change":
      local[k] = { base: change?.base ?? remote.edits[k].revision, body: event.body };
      break;
    case "saved":
      if (change && !same(change.body, event.body)) {
        local[k] = { ...change, base: event.edit.revision };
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
    case "retry":
      if (change) local[k] = { body: change.body, base: remote.edits[k].revision };
      break;
    case "error":
      if (change) local[k] = { ...change, error: event.message };
      break;
  }
  return { remote, local };
}

export function roomValue<K extends RoomSection>(state: RoomState, key: K): RoomContent[K] {
  return (state.local[key]?.body ?? state.remote.content[key]) as RoomContent[K];
}
