export type SavedScenario = {
  path: string;
  team: string;
  status: string;
  finish: string;
  champion: string;
  count: number;
};

/** Tab storage is editable. Accept only links the simulator itself builds.
 * The server revalidates picks against the current fixtures when restored. */
export function readSavedScenario(raw: string | null, seasonId: string): SavedScenario | null {
  if (!raw || raw.length > 10_000) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || !Number.isSafeInteger(data.count) || data.count < 0 ||
      ![data.team, data.status, data.finish, data.champion].every(value =>
        typeof value === "string" && value.length <= 512) ||
      typeof data.path !== "string" ||
      !/^\/simulator\?season=[\w.-]{1,128}&team=[\w.-]{1,128}(?:&p=[a-z0-9.]{1,4096})?(?:&b=[a-f0-9.]{1,650})?$/.test(data.path) ||
      new URLSearchParams(data.path.slice("/simulator?".length)).get("season") !== seasonId) return null;
    return data;
  } catch { return null; }
}
