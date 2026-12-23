"use client";

import { useRef, useState } from "react";
import { Avatar, Button } from "./ui";
import { MAX_SCREENS, matchesChannel, screenId, type TvStream } from "@/lib/tv-selection";

// Stay in the player, including native fullscreen. All choices are from
// the same verified list as the guide and expire with it.
export function TvChannelPicker({ available, playing, choose }: {
  available: TvStream[];
  playing: TvStream[];
  choose: (stream: TvStream, replace?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState("");
  const canAdd = playing.length < MAX_SCREENS;
  const replacing = playing.find(s => screenId(s) === target) ?? (canAdd ? null : playing[0]);
  const matches = available.filter(s => matchesChannel(s, query));
  const action = canAdd ? "Add stream" : "Switch stream";
  return (
    <>
      <Button size="sm" variant="accent" aria-haspopup="dialog" className="min-h-9 px-2.5"
        onClick={() => {
          setQuery("");
          setTarget("");
          dialog.current?.showModal();
          if (window.matchMedia("(pointer: fine)").matches) search.current?.focus();
        }}>
        <span aria-hidden className="text-lg leading-none">{canAdd ? "+" : "⇄"}</span>
        {action}
      </Button>
      <dialog ref={dialog} aria-label="Choose a live stream"
        className="m-auto w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border border-line bg-surface text-fg shadow-2xl backdrop:bg-black/70"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-center justify-between gap-2 px-4 pt-2">
            <h3 className="font-display text-xl font-semibold">Live channels</h3>
            <button type="button" className="min-h-11 px-2 text-sm text-muted hover:text-fg"
              onClick={() => dialog.current?.close()}>Cancel</button>
          </div>
          <div className="flex flex-wrap gap-2 border-b border-line-soft p-4 pt-2">
            <input ref={search} type="search" aria-label="Find a stream" placeholder="Team, player or caster"
              className="h-11 min-w-0 flex-1 basis-52 rounded-lg border border-line bg-bg px-3 text-base sm:text-sm"
              value={query} onChange={e => setQuery(e.target.value)} />
            <select aria-label="Where to play" className="h-11 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-sm"
              value={replacing ? screenId(replacing) : ""} onChange={e => setTarget(e.target.value)}>
              {canAdd && <option value="">Add to multiview</option>}
              {playing.map(s => <option key={screenId(s)} value={screenId(s)}>Replace @{s.login}</option>)}
            </select>
          </div>
          <div className="overflow-y-auto overscroll-contain p-2">
            {matches.map(s => (
              <button type="button" key={screenId(s)}
                aria-label={replacing ? "Replace @" + replacing.login + " with @" + s.login : "Add @" + s.login}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2"
                onClick={() => {
                  dialog.current?.close();
                  choose(s, replacing ? screenId(replacing) : undefined);
                }}>
                <span aria-hidden className="shrink-0"><Avatar name={s.name} src={s.avatarUrl} size={36} /></span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="font-semibold">@{s.login}</span> · <span className="text-accent">{s.label}</span>
                  <span className="block text-xs text-muted">{s.match ? s.match.home + " vs " + s.match.away : s.name}</span>
                </span>
                <span className="font-medium text-info">{replacing ? "Switch" : "+ Add"}</span>
              </button>
            ))}
            {!matches.length && <p role="status" className="p-4 text-center text-sm text-muted">No matching streams</p>}
          </div>
          <p className="border-t border-line-soft px-4 py-3 text-xs text-muted">New streams start muted. Use Listen to switch audio.</p>
        </div>
      </dialog>
    </>
  );
}
