export type TimeRange = { start: number; end: number };
export type TimeException = { date: string; ranges: TimeRange[] };
export type PlayTimes = { zone: string; week: TimeRange[][]; exceptions: TimeException[] };
export const MAX_DAILY_RANGES = 4;
export const MAX_TIME_EXCEPTIONS = 60;
export type TimeSuggestion = { ts: number; available: number; shared: number; seats: number };
