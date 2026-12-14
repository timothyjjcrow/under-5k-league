/** Same interpretation in the local preview and the server import. */
export function parseMatchId(input: string): string | null {
  return String(input).trim().match(/(\d{6,})/)?.[1] ?? null;
}
