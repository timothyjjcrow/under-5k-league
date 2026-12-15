/** Called on playback only. The login comes from the verified match listing. */
export function twitchPlayerUrl(login: string, parentHost: string): string {
  const params = new URLSearchParams({
    channel: login,
    parent: parentHost,
    autoplay: "true",
  });
  return `https://player.twitch.tv/?${params}`;
}
