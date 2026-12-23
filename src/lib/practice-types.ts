export type PracticePlayer = { id: string; name: string; mmr: number | null; roles: string };
export type PracticeStyle = "balanced" | "stars" | "value" | "roles";
export const styles: Record<PracticeStyle, string> = {
  balanced: "Balanced", stars: "Star players", value: "Save for bargains", roles: "Fill positions",
};
export type PracticeTeam = { id: string; name: string; captain: PracticePlayer; budget: number; style: PracticeStyle };
export type PracticeConfig = {
  teamSize: number;
  teams: PracticeTeam[];
  pool: PracticePlayer[];
  humanId: string;
  seed: number;
};
export type PracticeBid = { teamId: string; amount: number };
export type PracticeLot = { playerId: string; nominatorId: string; bids: PracticeBid[] };
export type Auction = {
  nominatorId: string | null;
  lot: PracticeLot | null;
  sales: PracticeLot[];
  done: boolean;
};
export type PracticeRoster = PracticeTeam & {
  remaining: number; members: { player: PracticePlayer; price: number }[]; // includes captain at 0
};
export type PracticeAction =
  | { type: "nominate"; playerId: string; amount: number }
  | { type: "bid"; amount: number }
  | { type: "auto"; withHuman?: boolean }
  | { type: "skip"; targets: string[] }
  | { type: "pass" | "finish" | "settle" };
