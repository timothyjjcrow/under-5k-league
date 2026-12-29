export type SavedScenario = {
  path: string;
  team: string;
  status: string;
  finish: string;
  champion: string;
  count: number;
};

/** Tab storage is editable. Accept only links the What if board itself
 * builds. Picks are checked against the current fixtures when restored. */
export function readSavedScenario(raw: string | null): SavedScenario | null {
  if (!raw || raw.length > 10_000) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || !Number.isSafeInteger(data.count) || data.count < 0 ||
      ![data.team, data.status, data.finish, data.champion].every(value =>
        typeof value === "string" && value.length <= 512) ||
      typeof data.path !== "string" ||
      !/^\/schedule\?whatif=[\w.-]{1,128}(?:&p=[a-z0-9.]{1,4096})?(?:&b=[a-f0-9.]{1,650})?$/.test(data.path)) return null;
    return data;
  } catch { return null; }
}
