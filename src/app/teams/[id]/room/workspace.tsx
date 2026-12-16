"use client";

import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getTeamRoom, saveTeamSection } from "@/app/actions/team-room";
import Link from "@/components/app-link";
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
import { conflicts, roomValue, workspace } from "@/lib/team-room-sync";

type Props = { teamId: string; plans: RoomContext[]; people: RoomPerson[]; scope: string; initial: RoomSection };
const lost = "Couldn’t reach the team room. Check your connection and retry.";
const secondary = buttonClasses("secondary", "sm", "min-h-11");

export function TeamWorkspace(props: Props) {
  const { teamId, scope } = props;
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
      getTeamRoom(teamId, scope).then(result => {
        if (!mounted) return;
        if (result.ok && result.data) setInitial(result.data);
        else setError(result.ok ? lost : result.error);
      }).catch(() => { if (mounted) setError(lost); });
    }, 0);
    return () => { mounted = false; clearTimeout(start); };
  }, [teamId, scope, attempt]);

  if (initial) return <Editor {...props} snapshot={initial} revoke={revoke} />;
  return (
    <Card className="space-y-3 p-5">
      <p role="status" className="text-sm text-muted">{error || "Opening your team’s plans…"}</p>
      {error && <button type="button" className={secondary} onClick={() => { setError(""); retry(); }}>Retry</button>}
    </Card>
  );
}

function Editor({ teamId, scope, people, plans, initial, snapshot, revoke }: Props & {
  snapshot: RoomSnapshot; revoke: (message: string) => void;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(workspace, { remote: snapshot, local: {} });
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
      const result = await getTeamRoom(teamId, scope, force ? undefined : version);
      if (!result.ok) {
        if (result.reason === "denied") revoke(result.error);
        else setError(result.error);
        return;
      }
      if (result.data) dispatch({ type: "sync", remote: result.data });
      setError("");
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
      const result = await saveTeamSection(teamId, scope, section, change.base, JSON.stringify(change.body));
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

  const sync = useEffectEvent(() => { if (!document.hidden) void refresh(); });
  useEffect(() => {
    const tick = () => sync();
    const timer = window.setInterval(tick, 25_000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, []);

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
    const protect = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    const preventLoss = (e: MouseEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ||
        !(e.target instanceof Element)) return;
      const link = e.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target === "_blank" || link.hasAttribute("download") ||
        link.getAttribute("href")?.startsWith("#")) return;
      if (!window.confirm("Leave the room and discard unsaved changes?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onSave);
    if (unsaved) {
      window.addEventListener("beforeunload", protect);
      document.addEventListener("click", preventLoss, true);
    }
    return () => {
      window.removeEventListener("keydown", onSave);
      window.removeEventListener("beforeunload", protect);
      document.removeEventListener("click", preventLoss, true);
    };
  }, [unsaved]);

  const proposed = local[tab];
  const conflict = conflicts(state, tab);
  const edit = edits[tab];
  const pool = roomValue(state, "pool");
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
            <select data-room-plan value={scope} disabled={unsaved || !!active}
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
              className={buttonClasses(tab === s ? "primary" : "secondary", "sm", "min-h-11 whitespace-normal")}
              onClick={() => { setTab(s); setReview(null); }}>
              {sectionName[s]}
              {(conflicts(state, s) || local[s]?.error) ? " !" : local[s] ? " •" : ""}
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
          <span data-room-status={flag} role="status"
            className={"min-w-0 flex-1 basis-40 text-sm " + (proposed?.error || conflict ? "text-accent" : "text-muted")}>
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
        {conflict && (
          <div className="space-y-3 rounded-lg border border-accent/40 p-3 text-sm" data-room-conflict>
            <p>{edit.editor ?? "A teammate"} saved this section while you were editing. Your changes are paused.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondary}
                onClick={() => setReview(review === edit.revision ? null : edit.revision)}>
                {review === edit.revision ? "Hide team version" : "Preview team version"}
              </button>
              <button type="button" className={secondary} data-room-accept onClick={() => {
                if (window.confirm("Discard your edits and load the team version?")) {
                  dispatch({ type: "discard", section: tab }); setReview(null);
                }
              }}>Use team version</button>
              <button type="button" className={secondary} data-room-replace onClick={() => {
                if (window.confirm("Replace this section of the team’s plan with your edits?")) {
                  dispatch({ type: "retry", section: tab }); setReview(null);
                }
              }}>Replace with my edits</button>
            </div>
          </div>
        )}
        {!!proposed?.error && !conflict && (
          <button type="button" className={secondary} onClick={() => {
            if (window.confirm("Discard your unsaved changes to this section?")) dispatch({ type: "discard", section: tab });
          }}>Discard unsaved changes</button>
        )}
      </Card>
      {conflict && review === edit.revision && (
        <section className="space-y-3 rounded-xl border border-accent p-3">
          <h2 className="font-semibold">Team version · Read only</h2>
          <RoomPreview tab={tab} remote={remote} people={people} />
        </section>
      )}
      {conflict && review === edit.revision && <h2 className="font-semibold">Your edits</h2>}
      <div hidden={tab !== "pool"}>
        <RoomPoolEditor people={people} value={pool} onChange={update("pool")} />
      </div>
      <div hidden={tab !== "draft"}>
        <RoomDraftEditor people={people} pool={pool} value={roomValue(state, "draft")} onChange={update("draft")} />
      </div>
      <div hidden={tab !== "map"}>
        <RoomMapEditor value={roomValue(state, "map")} onChange={update("map")} />
      </div>
      <div hidden={tab !== "notes"}>
        <RoomNotesEditor people={people} context={context} value={roomValue(state, "notes")} onChange={update("notes")} />
      </div>
    </div>
  );
}
