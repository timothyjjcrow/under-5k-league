/** Compact replay facts. An absent measurement is never a zero. */
export type CoachReplay = {
  lastHits10: number | null;
  gold10: number | null;
  laneEfficiency: number | null;
  deaths10: number | null;
  observerWards: number | null;
  sentryWards: number | null;
  dewards: number | null;
  stacks: number | null;
  stuns: number | null;
  deadSeconds: number | null;
  firstWard: number | null;
  firstBoots: number | null;
  firstUtility: { key: string; seconds: number } | null;
};

export type CoachGame = {
  id: string;
  matchId: string;
  dotaMatchId: string;
  /** The game's page when it isn't a league match (an inhouse result). */
  href?: string;
  startTime: number;
  durationSecs: number;
  userId: string;
  heroId: number;
  won: boolean;
  position: number | null;
  positionSource: "played" | "planned" | "signup" | null;
  mmr: number | null;
  kills: number;
  deaths: number;
  assists: number;
  teamKills: number | null;
  gpm: number | null;
  xpm: number | null;
  lastHits: number | null;
  heroDamage: number | null;
  towerDamage: number | null;
  replay: CoachReplay | null;
};
