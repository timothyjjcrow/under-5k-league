"use client";

import { useChannelPins } from "./team-pins";

export function useFavoriteChannels() {
  return useChannelPins().pinned;
}

export function FavoriteChannel({ login, userId }: { login: string; userId: string }) {
  const { pinned, togglePin } = useChannelPins();
  // The public handle can be renamed or reassigned by Twitch.
  const active = pinned.includes(userId);
  return (
    <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-xl text-muted hover:bg-surface-2 hover:text-accent aria-pressed:text-accent"
      title={(active ? "Remove @" : "Save @") + login + (active ? " from favorites" : " to favorites on this device")}
      aria-label={"Favorite @" + login} aria-pressed={active} onClick={() => togglePin(userId)}>
      <span aria-hidden>{active ? "★" : "☆"}</span>
    </button>
  );
}
