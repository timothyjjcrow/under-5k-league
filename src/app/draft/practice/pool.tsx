"use client";

import { useState } from "react";
import type { Auction, PracticeAction, PracticeConfig, PracticeRoster } from "@/lib/practice-types";
import { practiceFit } from "@/lib/practice-fit";
import { DOTA_ROLES, parseRoles, roleShort } from "@/lib/roles";
import { DEFAULTS } from "@/lib/constants";
import { Button, Card, Badge } from "@/components/ui";
import { field } from "./setup";

type Props = {
  state: Auction; config: PracticeConfig; team: PracticeRoster; targets: string[];
  ceiling: number; toggle: (id: string) => void; act: (action: PracticeAction) => void;
};

export function Pool({ state, config, team, targets, toggle, ceiling, act }: Props) {
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [amount, setAmount] = useState(String(DEFAULTS.MIN_BID));
  const [shortlist, setShortlist] = useState(false);
  const [order, setOrder] = useState("mmr");
  const unavailable = new Set(state.sales.map(lot => lot.playerId));
  if (state.lot) unavailable.add(state.lot.playerId);
  const next: string[] = practiceFit(team, config.teamSize).nextRoles;
  const pool = config.pool.filter(p => !unavailable.has(p.id));
  const targetSet = new Set(targets);
  const players = pool.filter(p => {
    if (search && !p.name.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (shortlist && !targetSet.has(p.id)) return false;
    const keys = parseRoles(p.roles);
    return role === "all" || (role === "fits" ? keys.some(k => next.includes(k)) : keys.includes(role));
  });
  players.sort((a, b) =>
    Number(targetSet.has(b.id)) - Number(targetSet.has(a.id)) ||
    (order === "name" ? 0 : ((b.mmr ?? 0) - (a.mmr ?? 0)) * (order === "low" ? -1 : 1)) ||
    a.name.localeCompare(b.name));
  const mine = state.nominatorId === team.id && !state.lot;
  const opening = Number(amount);
  const valid = /^\d+$/.test(amount) && opening >= DEFAULTS.MIN_BID && opening <= ceiling;
  return (
    <Card className="min-w-0 space-y-3 p-3 sm:p-4" id="practice-pool">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Available players · {pool.length}</h2>
        <Button type="button" size="sm" className="min-h-11" variant={shortlist ? "selected" : "secondary"}
          aria-pressed={shortlist} onClick={() => setShortlist(!shortlist)}>
          ★ Shortlist · {pool.filter(p => targetSet.has(p.id)).length}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm text-muted sm:grid-cols-4">
        <label className="col-span-2 min-w-0">Find a player
          <input className={field} type="search" value={search} data-practice-search onChange={e => setSearch(e.target.value)} />
        </label>
        <label className="min-w-0">Position
          <select value={role} className={field} onChange={e => setRole(e.target.value)}>
            <option value="all">All</option>
            <option value="fits">Fits my roster</option>
            {DOTA_ROLES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <label className="min-w-0">Sort by
          <select value={order} className={field} onChange={e => setOrder(e.target.value)}>
            <option value="mmr">Top MMR</option><option value="low">Low MMR</option><option value="name">Name</option>
          </select>
        </label>
      </div>
      {mine && (
        <label className="flex flex-wrap items-center gap-2 text-sm text-muted">
          Opening bid
          <input type="number" data-practice-opening className={field + " max-w-28"} min={DEFAULTS.MIN_BID} max={ceiling}
            value={amount} onChange={e => setAmount(e.target.value)} aria-invalid={!valid} />
          <span className={valid ? "" : "text-accent"}>Choose {DEFAULTS.MIN_BID} to {ceiling} gold</span>
        </label>
      )}
      <p className="text-xs text-muted">Star players to pin them. A fit fills another position, including through a role swap.</p>
      {!players.length && <Button variant="secondary" onClick={() => { setSearch(""); setRole("all"); setShortlist(false); }}>
        Clear player filters
      </Button>}
      <ul className="max-h-[32rem] divide-y divide-line-soft overflow-y-auto">
        {players.map(p => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
            <button type="button" className="size-11 shrink-0 text-xl text-accent" data-practice-star={p.id}
              aria-pressed={targetSet.has(p.id)} aria-label={"Shortlist " + p.name} onClick={() => toggle(p.id)}>
              {targetSet.has(p.id) ? "★" : "☆"}
            </button>
            <div className="min-w-0 flex-1 basis-28">
              <span className="font-medium">{p.name}</span>{" "}
              {parseRoles(p.roles).some(k => next.includes(k)) && <Badge tone="accent">Fit</Badge>}
              <p className="text-xs text-muted">{p.mmr ?? "—"} MMR · {roleShort(p.roles).join(", ") || "No listed position"}</p>
            </div>
            {mine && <Button type="button" data-practice-nominate={p.id} disabled={!valid} size="sm" className="min-h-11"
              onClick={() => {
                act({ type: "nominate", playerId: p.id, amount: opening });
                setAmount(String(DEFAULTS.MIN_BID));
                document.getElementById("practice-floor")?.scrollIntoView({ block: "start" });
              }}>Nominate</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
