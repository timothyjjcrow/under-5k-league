import { canCheckReplay, coachReplay } from "./coach-replay";
import { fetchOpenDotaMatch } from "./dota";
import { rebuildGameParticipants } from "./game-participants";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { prisma } from "./prisma";
import { rateLimit } from "./rate-limit";
import { claimThrottle, fixtureImportCooldownResource, providerCooldownResourcePrefix, stampResultChange } from "./settings";

const denied = { ok: false, message: "This league game is unavailable." };
const busy = { ok: false, message: "Replay checks are busy. Please try again in a minute." };
const missing = { ok: false, message: "No parsed replay is available yet. The scorecard is unchanged." };
const stale = { ok: false, message: "The scorecard changed. Reload before trying again." };

export async function refreshCoachReplay(userId: string, gameId: string) {
  if (!userId || typeof gameId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(gameId)) return denied;
  const now = Date.now();
  if (!rateLimit("coach:" + userId, { limit: 6, windowMs: 60_000 }, now).allowed) return busy;
  const game = await prisma.game.findUnique({ where: { id: gameId },
    select: { id: true, players: true, matchId: true, dotaMatchId: true, radiantWin: true, startTime: true, durationSecs: true } });
  if (!game || !canCheckReplay(game.dotaMatchId, game.durationSecs)) return denied;
  const lines = trustedGamePlayers(decodeGamePlayers(game.players, { coach: true, durationSecs: game.durationSecs }));
  const mine = lines.find(p => p.userId === userId);
  if (!mine) return denied;
  if (mine.coachReplay) return { ok: true, message: "Replay stats already loaded." };
  // Share one five-minute check across the ten players. Store it with the
  // existing fixture cooldowns so season removal cleans up these claims too.
  const prefix = providerCooldownResourcePrefix("open-dota-match-import", fixtureImportCooldownResource(game.matchId));
  if (!await claimThrottle("coach:match-lookup", 5, now)) return busy;
  if (!await claimThrottle(prefix + "coach:" + game.id, 300, now)) {
    return { ok: false, message: "This game was checked recently. Try again in five minutes." };
  }
  const match = await fetchOpenDotaMatch(game.dotaMatchId, { anonymousMatchLookup: true });
  if (!match) return { ok: false, message: "OpenDota didn’t return this match. Try again later." };
  if (!match.version) return missing;
  if (String(match.match_id) !== game.dotaMatchId || match.radiant_win !== game.radiantWin ||
    (game.startTime && game.startTime !== match.start_time) ||
    (game.durationSecs && game.durationSecs !== match.duration) || match.players.length !== 10) return stale;
  // Keep all original fields verbatim, including unknown legacy ones. Only
  // attach replay facts when the complete 5v5 scorecard matches the provider.
  const saved = JSON.parse(game.players);
  for (const [i, line] of lines.entries()) {
    const matches = match.players.filter(p => p.hero_id === line.heroId && (p.isRadiant ?? p.player_slot < 128) === line.isRadiant);
    if (matches.length !== 1) return stale;
    const [p] = matches;
    if ((line.accountId != null && line.accountId !== p.account_id) ||
        (line.providerPlayerSlot != null && line.providerPlayerSlot !== p.player_slot) ||
        p.kills !== line.kills || p.assists !== line.assists || p.deaths !== line.deaths) return stale;
    const stored = line.coachReplay;
    const facts = stored ?? coachReplay(match, p);
    if (!facts && line.userId === userId) return missing;
    if (facts && !stored) saved[i].coachReplay = facts;
  }

  const players = JSON.stringify(saved);
  const written = await prisma.$transaction(async tx => {
    const result = await tx.game.updateMany({ where: game, data: { players } });
    if (!result.count) return false;
    if (!await rebuildGameParticipants(tx, { gameId, expectedPlayers: players })) throw new Error("Replay source changed");
    await stampResultChange(tx);
    return true;
  });
  return written ? { ok: true, message: "Replay stats added." } : stale;
}
