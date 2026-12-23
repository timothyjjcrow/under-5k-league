import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTeamRoom, saveTeamSection } from "@/app/actions/team-room";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { emptyPool, emptyDraft } from "@/lib/room-draft";
import { emptyNotes } from "@/lib/room-notes";
import { roomCursor } from "@/lib/team-room";
import { readRoom, roomLinks, roomShell, saveRoom } from "@/lib/team-room-service";
import { makeCaptain, makeSeason, makeUser, raceAll, resetDb, sessionFor } from "./factories";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
const session = vi.mocked(requireUser);
const notes = (scouting: string) => JSON.stringify({ ...emptyNotes(), scouting });
const privateText = "Team A plan <b>do not publish</b>";
beforeEach(async () => {
  session.mockReset();
  await resetDb();
});

async function setup() {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const seasonId = season.id;
  const { user, team } = await makeCaptain(seasonId, "A", 100, 0);
  const visitor = await makeCaptain(seasonId, "B", 100, 1);
  const other = await makeCaptain(seasonId, "C", 100, 2);
  const match = await prisma.match.create({ data: {
    seasonId, week: 2, homeTeamId: visitor.team.id, awayTeamId: team.id,
  } });
  const elsewhere = await prisma.match.create({ data: {
    seasonId, week: 1, homeTeamId: other.team.id, awayTeamId: visitor.team.id,
  } });
  const player = await makeUser("Support");
  const coach = await makeUser("Coach");
  const member = await prisma.teamMember.create({ data: { seasonId, teamId: team.id, userId: player.id } });
  const staff = await prisma.teamStaff.create({ data: { teamId: team.id, userId: coach.id } });
  const scrim = await prisma.scrim.create({ data: {
    seasonId, hostTeamId: team.id, opponentTeamId: visitor.team.id,
    createdById: user.id, scheduledAt: new Date(),
  } });
  return {
    seasonId, teamId: team.id, captain: user, visitor, other, player, member, coach, staff,
    match, scope: "match-" + match.id, elsewhere: "match-" + elsewhere.id, scrim: "scrim-" + scrim.id,
  };
}

describe("team room authorization and edits", () => {
  it("keeps each side's strategy private even in the same series or scrim", async () => {
    const { teamId, captain, player, scope, scrim, visitor, coach, elsewhere, other, match } = await setup();
    const outsider = await makeUser("Standin");
    await prisma.standinAssignment.create({ data: { matchId: match.id, teamId, standinUserId: outsider.id } });
    const admin = await makeUser("Admin", "ADMIN");
    const edit = await saveRoom(teamId, player.id, scope, "notes", "", notes(privateText));
    expect(edit).toMatchObject({ ok: true, data: { editor: player.name } });
    for (const user of [captain, player, coach]) {
      const open = await readRoom(teamId, user.id, scope);
      expect(open).toMatchObject({ ok: true, data: { content: { notes: { scouting: privateText } } } });
      if (!open.ok || !open.data) throw new Error("Expected room");
      expect(await readRoom(teamId, user.id, scope, roomCursor(open.data.edits, open.data.context)))
        .toEqual({ ok: true, data: null });
    }
    expect(JSON.stringify(await roomShell(teamId, coach.id))).not.toContain(privateText);
    expect(await saveRoom(teamId, coach.id, scrim, "notes", "", notes("practice"))).toMatchObject({ ok: true });
    for (const user of [outsider, admin, visitor.user]) {
      expect(await roomShell(teamId, user.id)).toBeNull();
      for (const plan of [scope, scrim]) {
        expect(await readRoom(teamId, user.id, plan)).toMatchObject({ ok: false, reason: "denied" });
        expect(await saveRoom(teamId, user.id, plan, "notes", "", notes("spy"))).toMatchObject({ ok: false, reason: "denied" });
      }
    }
    for (const plan of [scope, scrim]) {
      expect(await readRoom(visitor.team.id, visitor.user.id, plan)).toMatchObject({ ok: true, data: { content: { notes: emptyNotes() } } });
    }
    expect(await readRoom(teamId, captain.id, elsewhere)).toMatchObject({ ok: false, reason: "denied" });
    expect(await saveRoom(other.team.id, other.user.id, scope, "notes", "", notes("spy"))).toMatchObject({ ok: false, reason: "denied" });
  });
  it("rechecks the session and team role after a page load and never returns private contents on failure", async () => {
    const f = await setup();
    session.mockRejectedValueOnce(new Error("private information"));
    expect(await getTeamRoom(f.coach.id, f.teamId, f.scope)).toMatchObject({ ok: false, reason: "denied" });
    session.mockResolvedValue(sessionFor(f.coach));
    expect(await saveTeamSection(f.coach.id, f.teamId, f.scope, "notes", "", notes(privateText))).toMatchObject({ ok: true });
    const open = await getTeamRoom(f.coach.id, f.teamId, f.scope);
    if (!open.ok || !open.data) throw new Error("No plan");
    expect(await roomLinks(f.coach.id, f.seasonId)).toHaveLength(1);
    // Both accounts have access, but switching accounts in another tab must
    // not attribute this coach's unsaved draft to a teammate.
    session.mockResolvedValue(sessionFor(f.player));
    expect(await getTeamRoom(f.coach.id, f.teamId, f.scope)).toMatchObject({ ok: false, reason: "denied" });
    expect(await saveTeamSection(f.coach.id, f.teamId, f.scope, "notes", open.data.edits.notes.revision, notes("changed")))
      .toMatchObject({ ok: false, reason: "denied" });
    await prisma.teamStaff.delete({ where: { id: f.staff.id } });
    await prisma.teamMember.delete({ where: { id: f.member.id } });
    for (const removed of [f.coach, f.player]) {
      session.mockResolvedValue(sessionFor(removed));
      const read = await getTeamRoom(removed.id, f.teamId, f.scope);
      expect(read).toMatchObject({ ok: false, reason: "denied" });
      expect(JSON.stringify(read)).not.toContain(privateText);
      const save = await saveTeamSection(removed.id, f.teamId, f.scope, "notes", open.data.edits.notes.revision, notes("changed"));
      expect(save).toMatchObject({ ok: false, reason: "denied" });
      expect(await roomLinks(removed.id, f.seasonId)).toHaveLength(0);
    }
    await prisma.team.update({ where: { id: f.teamId }, data: { withdrawn: true } });
    expect(await readRoom(f.teamId, f.captain.id, f.scope)).toMatchObject({ ok: false, reason: "denied" });
    await prisma.team.update({ where: { id: f.teamId }, data: { withdrawn: false } });
    await prisma.season.update({ where: { id: f.seasonId }, data: { isActive: false } });
    expect(await readRoom(f.teamId, f.captain.id, f.scope)).toMatchObject({ ok: false, reason: "denied" });
  });
  it("closes links, open rooms and edits when coach management ends at season completion", async () => {
    const { captain, coach, player, teamId, seasonId, scope } = await setup();
    expect(await saveRoom(teamId, captain.id, scope, "notes", "", notes("plan"))).toMatchObject({ ok: true });
    await prisma.season.update({ where: { id: seasonId }, data: { status: "COMPLETE" } });
    for (const person of [coach, player, captain]) {
      expect(await roomLinks(person.id, seasonId)).toHaveLength(0);
      expect(await roomShell(teamId, person.id)).toBeNull();
      expect(await readRoom(teamId, person.id, scope)).toMatchObject({ ok: false, reason: "denied" });
      expect(await saveRoom(teamId, person.id, scope, "notes", "", notes("other"))).toMatchObject({ ok: false, reason: "denied" });
    }
  });
  it("rejects stale writes, including racing first saves, without discarding independent changes", async () => {
    const { captain, player, scope, teamId } = await setup();
    const compete = (revision: string) => raceAll([captain, player].map(u =>
      () => saveRoom(teamId, u.id, scope, "notes", revision, notes(u.name))));
    let old = "";
    for (let i = 0; i < 2; i++) {
      const edits = await compete(old);
      expect(edits.filter(e => e.ok)).toHaveLength(1);
      expect(edits.find(e => !e.ok)).toMatchObject({ reason: "conflict" });
      const winner = edits.find(e => e.ok)!;
      expect(winner.data.revision).not.toBe(old);
      old = winner.data.revision;
      expect(await readRoom(teamId, captain.id, scope)).toMatchObject({
        ok: true, data: { content: { notes: { scouting: winner.data.editor } } },
      });
    }
    expect(await saveRoom(teamId, player.id, scope, "map", "", '{"marks":[]}')).toMatchObject({ ok: true });
    expect(await saveRoom(teamId, player.id, scope, "draft", "", JSON.stringify(emptyDraft()))).toMatchObject({ ok: true });
    expect(await saveRoom(teamId, player.id, scope, "notes", "", notes("stale"))).toMatchObject({ reason: "conflict" });
    expect(await prisma.teamRoomSection.count({ where: { teamId } })).toBe(3);
  });
  it("keeps one roster pool across all plans and rejects forged assignments or games", async () => {
    const { captain, visitor, member, player, scope, teamId } = await setup();
    const pool = (userId: string) => JSON.stringify({ members: [{ userId, positions: ["1"], lanes: ["safe"], heroes: [2] }] });
    const save = (body: string) => saveRoom(teamId, captain.id, scope, "pool", "", body);
    for (const body of [pool(visitor.user.id), "{", '{"members":[],"extra":1}', " ".repeat(50_000)]) {
      expect(await save(body)).toMatchObject({ reason: "invalid" });
    }
    const saved = await save(pool(player.id));
    if (!saved.ok) throw new Error("Failed to save pool " + saved.reason);
    expect(await readRoom(teamId, player.id, "general")).toMatchObject({
      data: { content: { pool: JSON.parse(pool(player.id)), notes: emptyNotes() } },
    });
    const wrongGame = { ...emptyNotes(), reviews: [{ gameId: "bogus", keep: "lanes", change: "", next: "" }] };
    expect(await saveRoom(teamId, player.id, scope, "notes", "", JSON.stringify(wrongGame))).toMatchObject({ reason: "invalid" });
    await prisma.teamMember.delete({ where: { id: member.id } });
    expect(await saveRoom(teamId, captain.id, scope, "pool", saved.data.revision, JSON.stringify(emptyPool())))
      .toMatchObject({ ok: true });
    expect(await readRoom(teamId, captain.id, scope)).toMatchObject({ data: { content: { pool: emptyPool() } } });
  });
});
