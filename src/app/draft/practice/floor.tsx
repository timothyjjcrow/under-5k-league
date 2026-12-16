"use client";

import { useState } from "react";
import { Badge, Button, Card, textLink } from "@/components/ui";
import { practiceOffer } from "@/lib/practice-engine";
import type { Auction, PracticeAction, PracticeConfig, PracticeRoster } from "@/lib/practice-types";
import { roleLabels } from "@/lib/roles";
import { field } from "./setup";

export type FloorProps = {
  config: PracticeConfig; current: Auction; mine: PracticeRoster; ceiling: number; targets: string[];
  act: (action: PracticeAction) => void;
};

export function Floor({ config, current, mine, ceiling, act, targets }: FloorProps) {
  const lot = current.lot;
  const high = lot?.bids.at(-1);
  const bidder = config.teams.find(t => t.id === high?.teamId);
  const nominator = config.teams.find(t => t.id === current.nominatorId);
  const player = config.pool.find(p => p.id === lot?.playerId);
  const [amount, setAmount] = useState(String((high?.amount ?? 0) + 1));
  const leading = high?.teamId === mine.id;
  const valid = high && /^\d+$/.test(amount) && Number(amount) > high.amount && Number(amount) <= ceiling;
  const challenge = !!practiceOffer(config, current);
  const mineNext = current.nominatorId === mine.id;
  return (
    <Card className="space-y-4 p-4 sm:p-5" data-practice-lot={lot?.playerId} aria-live="polite">
      {player && lot && high && bidder ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-52">
              <p className="text-xs text-muted">Nominated by {nominator?.name}</p>
              <h2 className="mt-1 text-2xl font-semibold">{player.name}</h2>
              {targets.includes(player.id) && <Badge tone="accent">★ On your shortlist</Badge>}
              <p className="text-sm text-muted">{player.mmr ?? "—"} MMR · {roleLabels(player.roles).join(", ") || "No listed position"}</p>
            </div>
            <div className="min-w-0">
              <div className="font-display text-3xl font-semibold text-accent tabular-nums">{high.amount} gold</div>
              <p className="text-sm">{leading ? "You lead" : bidder.name + " leads"}</p>
            </div>
          </div>
          {!leading && ceiling > high.amount && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={e => {
              e.preventDefault();
              if (valid) act({ type: "bid", amount: Number(amount) });
            }}>
              <label className="min-w-0 max-w-44 flex-1 basis-36 text-sm text-muted">Your bid · up to {ceiling}
                <input type="number" data-practice-bid-amount value={amount} className={field} min={high.amount + 1}
                  max={ceiling} onChange={e => setAmount(e.target.value)} />
              </label>
              <Button type="submit" className="min-h-11" data-practice-bid disabled={!valid}>Bid</Button>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => setAmount(String(ceiling))}>Set max</Button>
            </form>
          )}
          {!leading && ceiling <= high.amount && <p className="text-sm text-muted">
            {ceiling === 0 ? "Your roster is full or out of gold." : "This bid is above your limit after reserving gold for open seats."}
          </p>}
          <div className="flex flex-wrap items-center gap-2">
            {challenge && <Button type="button" data-practice-step variant="secondary" onClick={() => act({ type: "auto" })}>Next rival bid</Button>}
            <Button type="button" data-practice-pass variant={leading && !challenge ? "primary" : "secondary"}
              onClick={() => act({ type: "pass" })}>
              {leading ? challenge ? "Hold my bid and settle" : "Complete purchase" : "Pass and settle"}
            </Button>
          </div>
          <details>
            <summary className="cursor-pointer py-2 text-sm text-info">Bid history · {lot.bids.length}</summary>
            <ol className="max-h-56 space-y-1 overflow-y-auto text-sm">
              {[...lot.bids].reverse().map(b => <li key={b.amount} className="flex justify-between gap-2">
                <span>{config.teams.find(t => t.id === b.teamId)?.name}</span>
                <span className="tabular-nums">{b.amount}</span>
              </li>)}
            </ol>
          </details>
        </>
      ) : (
        <>
          <h2 className="text-xl font-semibold">{mineNext ? "Your nomination" : nominator?.name + " nominates next"}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {mineNext && <a href="#practice-pool" className={textLink("inline-flex min-h-11 items-center")}>Choose a player ↓</a>}
            <Button type="button" variant={mineNext ? "secondary" : "primary"} data-practice-step
              onClick={() => act({ type: "auto" })}>{mineNext ? "Nominate for me" : "Reveal nomination"}</Button>
            {!mineNext && ceiling > 0 && <Button type="button" variant="secondary" data-practice-skip
              onClick={() => act({ type: "skip", targets })}>Skip to my turn</Button>}
          </div>
          {!mineNext && ceiling > 0 && <p className="text-sm text-muted">
            Skipping passes on rival nominations until your turn. It stops early for anyone on your shortlist.
          </p>}
        </>
      )}
    </Card>
  );
}

export function Sales({ current, config, rewind }: {
  current: Auction; config: PracticeConfig; rewind: (index: number) => void;
}) {
  const players = new Map(config.pool.map(p => [p.id, p.name]));
  const teams = new Map(config.teams.map(t => [t.id, t.name]));
  return (
    <Card data-practice-sales className="space-y-2 p-4">
      <h2 className="text-lg font-semibold">Sales · {current.sales.length}</h2>
      <p className="text-xs text-muted">Rewind to the nomination before a sale. Undo takes you back to your previous spot.</p>
      <ol className="max-h-[26rem] divide-y divide-line-soft overflow-y-auto">
        {current.sales.map((sale, i) => {
          const winner = sale.bids.at(-1)!;
          return (
            <li key={sale.playerId} data-practice-sale={i} className="flex flex-wrap items-start gap-3 py-3">
              <details className="min-w-0 flex-1 basis-40 text-sm">
                <summary className="cursor-pointer">
                  #{i + 1} · {players.get(sale.playerId)} · {winner.amount} gold{" "}
                  {winner.teamId === config.humanId && <Badge tone="accent">Yours</Badge>}
                  <span className="block text-muted">{teams.get(winner.teamId)} · {sale.bids.length} bids</span>
                </summary>
                <ol className="mt-2 text-xs text-muted">
                  {sale.bids.map(b => <li key={b.amount}>{teams.get(b.teamId)} · {b.amount}</li>)}
                </ol>
              </details>
              <Button type="button" data-practice-rewind={i} size="sm" className="min-h-11" variant="secondary"
                onClick={() => rewind(i)}>Rewind</Button>
            </li>
          );
        }).reverse()}
      </ol>
    </Card>
  );
}
