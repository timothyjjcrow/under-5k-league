"use client";

import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getTeamRoom, saveTeamSection } from "@/app/actions/team-room";
import Link from "@/components/app-link";
import { useUnsavedChanges } from "@/components/use-unsaved-changes";
import { CopyPostLink } from "@/components/copy-post-link";
import { RoomDraftEditor, RoomPoolEditor } from "@/components/room-draft";
import { RoomMapEditor } from "@/components/room-map";
import { RoomPreview } from "@/components/room-preview";
import { RoomNotesEditor } from "@/components/room-notes";
import { Card, buttonClasses, textLink } from "@/components/ui";
import {
  roomCursor, roomPath, roomSections, sectionName, type RoomContent, type RoomContext,
  type RoomPerson, type RoomSection, type RoomSnapshot,
} from "@/lib/team-room";
import { watchRoom } from "@/lib/team-room-poll";
import { combinedEdit, conflicts, roomValue, workspace } from "@/lib/team-room-sync";

type Props = { viewerId: string; teamId: string; plans: RoomContext[]; people: RoomPerson[]; scope: string; initial: RoomSection };
const lost = "Couldn’t reach the team room. Check your connection and retry.";
const secondary = buttonClasses("secondary", "sm", "min-h-11");

export function TeamWorkspace(props: Props) {
  const { viewerId, teamId, scope } = props;
  const [initial, setInitial] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  function revoke(message: string) {
    setInitial(null);
    setError(message);
  }

  useEffect(() => {
    let mounted = true;
    const start = setTimeout(() => {
      getTeamRoom(viewerId, teamId, scope).then(result => {
        if (!mounted) return;
        if (result.ok && result.data) setInitial(result.data);
        else setError(result.ok ? lost : result.error);
      }).catch(() => { if (mounted) setError(lost); });
    }, 0);
    return () => { mounted = false; clearTimeout(start); };
  }, [viewerId, teamId, scope, attempt]);

  if (initial) return <Editor {...props} snapshot={initial} revoke={revoke} />;
  return (
    <Card className="space-y-3 p-5">
      <p role="status" className="text-sm text-muted">{error || "Opening your team’s plans…"}</p>
      {error && <button type="button" className={secondary} onClick={() => { setError(""); retry(); }}>Retry</button>}
    </Card>
  );
}

function Editor({ viewerId, teamId, scope, people, plans, initial, snapshot, revoke }: Props & {
  snapshot: RoomSnapshot; revoke: (message: string) => void;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(workspace, { remote: snapshot, local: {} });
  const [draftingTask, setDraftingTask] = useState(false);
  const [tab, setTab] = useState(initial);
  const [active, setActive] = useState<RoomSection | "read" | null>(null);
  const [error, setError] = useState("");
  const [review, setReview] = useState<string | null>(null);
  const lock = useRef(false);
  const { remote, local } = state;
  const { context, edits } = remote;
  const dirty = roomSections.filter(s => local[s]);
  const unsaved = dirty.length > 0;
  const version = roomCursor(edits, context);
  const pending = dirty.find(s => !local[s]?.error && !conflicts(state, s));

  async function refresh(force = false) {
    if (lock.current) return;
    lock.current = true;
    setActive("read");
    try {
      const result = await getTeamRoom(viewerId, teamId, scope, force ? undefined : version);
      if (!result.ok) {
        if (result.reason === "denied") revoke(result.error);
        else setError(result.error);
        return;
      }
      if (result.data) dispatch({ type: "sync", remote: result.data });
      setError("");
      return result.data !== null;
    } catch { setError(lost); }
    finally {
      lock.current = false;
      setActive(null);
    }
  }

  async function save(section: RoomSection) {
    const change = local[section];
    if (!change || conflicts(state, section) || lock.current) return;
    lock.current = true;
    setActive(section);
    let reload = false;
    try {
      const result = await saveTeamSection(viewerId, teamId, scope, section, change.base, JSON.stringify(change.body));
      if (result.ok) {
        dispatch({ type: "saved", section, body: change.body, edit: result.data });
        setError("");
      } else if (result.reason === "denied") {
        revoke(result.error);
      } else {
        dispatch({ type: "error", section, message: result.error });
        reload = result.reason === "conflict";
      }
    } catch { dispatch({ type: "error", section, message: lost }); }
    finally { lock.current = false; setActive(null); }
    if (reload) await refresh(true);
  }

  const sync = useEffectEvent(async () => !!(await refresh()) || unsaved);
  useEffect(() => watchRoom(() => sync()), []);

  const savePending = useEffectEvent(() => {
    if (pending) void save(pending);
  });
  const body = pending ? local[pending]?.body : undefined;
  useEffect(() => {
    if (!pending || active) return;
    const timer = window.setTimeout(() => savePending(), 1400);
    return () => clearTimeout(timer);
  }, [pending, body, active]);

  const saveNow = useEffectEvent(() => { void save(tab); });
  useEffect(() => {
    const onSave = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow();
      }
    };
    window.addEventListener("keydown", onSave);
    return () => window.removeEventListener("keydown", onSave);
  }, []);
  useUnsavedChanges(unsaved || draftingTask, "Leave the room and discard unsaved changes?");

  const proposed = local[tab];
  const conflict = conflicts(state, tab);
  const edit = edits[tab];
  const reviewing = conflict && review === edit.revision;
  const combined = reviewing ? combinedEdit(state, tab) : null;
  const pool = roomValue(state, "pool");
  const notes = roomValue(state, "notes");
  const myTasks = notes.tasks.filter(task => !task.done && task.owner === viewerId).length;
  const selected = roomPath(teamId, scope, tab);
  const update = <K extends RoomSection>(section: K) => (body: RoomContent[K]) =>
    dispatch({ type: "change", section, body });
  const flag = conflict ? "conflict" : proposed?.error ? "failed" : active === tab ? "saving"
    : proposed ? "pending" : "saved";
  const status = conflict ? "Newer team version available" : proposed?.error ?? (active === tab ? "Saving…"
    : proposed ? "Unsaved changes" : edit.at
      ? "Saved by " + (edit.editor ?? "a teammate") + " · " + new Date(edit.at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })
      : "Changes save automatically");
  return (
    <div className="space-y-4" data-room-open={scope}>
      <Card className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
          <label className="min-w-0 flex-1 basis-64 text-sm text-muted">
            Plan
            <select data-room-plan value={scope} disabled={unsaved || draftingTask || !!active}
              className="mt-1 block h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2 px-3 text-base text-fg"
              onChange={e => router.push(roomPath(teamId, e.target.value, tab === "pool" ? "notes" : tab))}>
              {plans.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          {context.href && <Link href={context.href} className={textLink("inline-flex min-h-11 items-center text-sm")}>
            Open {context.kind === "match" ? "series" : "scrim"} →
          </Link>}
          <CopyPostLink key={selected} path={selected} title="private team room" />
        </div>
        <p className="text-xs leading-relaxed text-muted">
          Hero pools apply to every plan. Drafts, maps and notes stay with the selected plan.
          Only teammates and coaches can open a copied link.
        </p>
        <nav aria-label="Team tools" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {roomSections.map(s => (
            <button key={s} type="button" data-room-tab={s} aria-pressed={tab === s}
              className={buttonClasses(tab === s ? "selected" : "secondary", "sm", "h-auto min-h-11 whitespace-normal sm:h-auto")}
              onClick={() => { setTab(s); setReview(null); }}>
              <span>
                {sectionName[s]}
                {(conflicts(state, s) || local[s]?.error) ? " !" : local[s] ? " •" : ""}
                {s === "notes" && myTasks > 0 && <span className="block text-xs">{myTasks} for you</span>}
              </span>
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
          <span data-room-status={flag} role="status"
            className={"min-w-0 flex-1 basis-24 text-sm " + (proposed?.error || conflict ? "text-accent" : "text-muted")}>
            {status}
          </span>
          <button type="button" className={secondary} disabled={!!active} onClick={() => refresh(true)}>
            {active === "read" ? "Refreshing…" : "Refresh"}
          </button>
          {!conflict && <button type="button" data-room-save
            className={buttonClasses("primary", "sm", "min-h-11")} disabled={!proposed || !!active}
            onClick={() => save(tab)}>Save now</button>}
        </div>
        {error && <p role="alert" className="text-sm text-accent">{error}</p>}
        {unsaved && <p className="text-xs text-muted">
          Finish saving before switching plans. Pending · {dirty.map(s => sectionName[s]).join(", ")}
        </p>}
        {draftingTask && <p className="text-sm text-accent" role="status" data-room-task-draft>
          Add or clear the new task in Team notebook before switching plans.
        </p>}
        {conflict && (
          <div className="space-y-3 rounded-lg border border-accent/40 p-3 text-sm" data-room-conflict>
            <p>{edit.editor ?? "A teammate"} saved this section while you were editing. Your changes are paused.</p>
            <p className="text-muted">{!reviewing ? "Preview the team version to choose which edits to keep."
              : combined ? "These edits can be combined. Review the result below before saving."
                : "These edits need a manual review. Copy anything you want to keep into your edits before replacing the team version."}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondary}
                aria-expanded={reviewing} onClick={() => setReview(reviewing ? null : edit.revision)}>
                {review === edit.revision ? "Hide team version" : "Preview team version"}
              </button>
              <button type="button" className={secondary} disabled={!reviewing || !!active} data-room-accept onClick={() => {
                if (window.confirm("Discard your edits and load the team version?")) {
                  dispatch({ type: "discard", section: tab, revision: edit.revision }); setReview(null);
                }
              }}>Use team version</button>
              <button type="button" className={secondary} disabled={!reviewing || !!active} data-room-replace onClick={() => {
                if (window.confirm("Replace this section of the team’s plan with your edits?")) {
                  dispatch({ type: "retry", section: tab, revision: edit.revision }); setReview(null);
                }
              }}>Replace with my edits</button>
            </div>
          </div>
        )}
        {!!proposed?.error && !conflict && (
          <button type="button" className={secondary} onClick={() => {
            if (window.confirm("Discard your unsaved changes to this section?")) dispatch({ type: "discard", section: tab, revision: edit.revision });
          }}>Discard unsaved changes</button>
        )}
      </Card>
      {combined && (
        <section className="space-y-3 rounded-xl border border-line p-3" data-room-combined>
          <h2 className="font-semibold">Combined edits · Preview</h2>
          <RoomPreview tab={tab} remote={{ ...remote, content: { ...remote.content, [tab]: combined } }} people={people} />
          <button type="button" disabled={!!active} className={buttonClasses("primary", "sm", "min-h-11")}
            onClick={() => {
              dispatch({ type: "combine", section: tab, revision: edit.revision });
              setReview(null);
            }}>Keep both and save</button>
        </section>
      )}
      {reviewing && (
        <section className="space-y-3 rounded-xl border border-accent p-3">
          <h2 className="font-semibold">Team version · Read only</h2>
          <RoomPreview tab={tab} remote={remote} people={people} />
        </section>
      )}
      {reviewing && <h2 className="font-semibold">Your edits</h2>}
      <div hidden={tab !== "pool"}>
        <RoomPoolEditor viewerId={viewerId} people={people} value={pool} onChange={update("pool")} />
      </div>
      <div hidden={tab !== "draft"}>
        <RoomDraftEditor people={people} pool={pool} value={roomValue(state, "draft")} onChange={update("draft")} />
      </div>
      <div hidden={tab !== "map"}>
        <RoomMapEditor value={roomValue(state, "map")} onChange={update("map")} />
      </div>
      <div hidden={tab !== "notes"}>
        <RoomNotesEditor people={people} context={context} value={notes} onChange={update("notes")}
          viewerId={viewerId} onTaskDraft={setDraftingTask} />
      </div>
    </div>
  );
}
