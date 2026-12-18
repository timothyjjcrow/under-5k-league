// Fixed counters only. No channel IDs, paths, durations or spectator records.
export const tvEvents = {
  visit: "Guide visits",
  start: "Player opens",
  playing: "Playback confirmed",
  second: "Multiviews started",
  blocked: "Blocked starts",
  failed: "Offline or timed out",
  fallback: "Basic player opens",
  back: "Returns to guide",
  easy: "Easy to find a stream",
  difficult: "Hard to find a stream",
  trouble: "Playback problems",
} as const;
export type TvEvent = keyof typeof tvEvents;

export function countTvEvent(event: TvEvent) {
  if (navigator.doNotTrack === "1" && !["easy", "difficult", "trouble"].includes(event)) {
    return Promise.resolve(false);
  }
  return fetch("/api/tv/events", {
    method: "POST", headers: { "X-TV-Event": event }, keepalive: true,
    mode: "same-origin", credentials: "omit", referrerPolicy: "no-referrer",
  }).then(response => response.ok, () => false);
}
