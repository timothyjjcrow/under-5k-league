/** Called on playback only. The login comes from the verified match listing. */
export function twitchPlayerUrl(login: string, parentHost: string, muted = false): string {
  const params = new URLSearchParams({
    channel: login,
    parent: parentHost,
    autoplay: "true",
  });
  if (muted) params.set("muted", "true");
  return `https://player.twitch.tv/?${params}`;
}
