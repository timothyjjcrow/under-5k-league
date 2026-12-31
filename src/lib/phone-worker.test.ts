import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

// public/sw.js as a phone runs it: what a push shows, and what its buttons do.

type Shown = { title: string; body: string; actions?: { action: string }[]; data: Record<string, unknown> };

function phone(reply: { ok: boolean; body: unknown } | null = null) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const shown: Shown[] = [];
  const openWindow = vi.fn();
  const fetch = vi.fn(async () => {
    if (!reply) throw new Error("offline");
    return { ok: reply.ok, json: async () => reply.body };
  });
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) => { handlers[type] = handler; },
    registration: { showNotification: async (title: string, rest: Omit<Shown, "title">) => { shown.push({ title, ...rest }); } },
    clients: { matchAll: async () => [], openWindow },
    location: { origin: "https://league.example" },
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), { self, fetch, URL, Date, AbortSignal, JSON, Math });
  const run = async (type: string, event: object) => {
    const waits: Promise<unknown>[] = [];
    handlers[type]({ ...event, waitUntil: (work: Promise<unknown>) => waits.push(work) });
    await Promise.all(waits);
  };
  return {
    handlers, shown, fetch, openWindow,
    push: (message: object) => run("push", { data: { json: () => message } }),
    tap: (action = "") => run("notificationclick", {
      action, notification: { data: shown.at(-1)!.data, tag: "match-m", close: () => {} },
    }),
  };
}

const checkin = { matchId: "m", revision: 3, userId: "u", canDecline: true };
const ask = { title: "Can you play?", body: "A vs B", url: "/matches/m", tag: "match-m", checkin };

describe("the phone's worker", () => {
  it("never touches page loads", () => {
    expect(Object.keys(phone().handlers).sort()).toEqual(["activate", "install", "notificationclick", "push"]);
  });

  it("shows answer buttons only for a check-in, and no way out for a standin", async () => {
    const p = phone();
    await p.push(ask);
    await p.push({ ...ask, checkin: { ...checkin, canDecline: false } });
    await p.push({ ...ask, checkin: undefined, when: Date.UTC(2027, 0, 2, 20) });
    expect(p.shown.map((s) => s.actions!.map((a) => a.action))).toEqual([["IN", "OUT"], ["IN"], []]);
    expect(p.shown[2].body).toMatch(/2.* \u00b7 A vs B$/);
  });

  it("answers on the spot and says what was saved", async () => {
    const p = phone({ ok: true, body: { message: "You're confirmed for the match" } });
    await p.push(ask);
    await p.tap("IN");
    const [url, init] = p.fetch.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect([url, init.method]).toEqual(["/api/checkin", "POST"]);
    expect(JSON.parse(init.body)).toEqual({ matchId: "m", revision: 3, userId: "u", status: "IN" });
    expect(p.shown.at(-1)).toMatchObject({ title: "You're in", body: "You're confirmed for the match" });
    expect(p.openWindow).not.toHaveBeenCalled();
  });

  it("says so when it didn't save, and a plain tap opens the match", async () => {
    const refused = phone({ ok: false, body: { error: "The kickoff changed" } });
    await refused.push(ask);
    await refused.tap("OUT");
    expect(refused.shown.at(-1)).toMatchObject({ title: "That didn't go through", body: "The kickoff changed" });
    const offline = phone();
    await offline.push(ask);
    await offline.tap("IN");
    expect(offline.shown.at(-1)!.title).toBe("That didn't go through");
    await offline.tap();
    expect(offline.openWindow).toHaveBeenCalledWith("https://league.example/matches/m");
  });
});
