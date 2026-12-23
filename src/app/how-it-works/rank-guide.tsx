"use client";

import { useRef, useState } from "react";
import { HARD_MMR_CEILING } from "@/lib/constants";
import { EDITABLE_RANK_TIERS, clampMmrToRank, formatMmrRange, rankMedalName } from "@/lib/rank";
import { effectiveSoftMmrLimit, medalProvesIneligible } from "@/lib/registration";
import { RankMedal } from "@/components/ui";
import { cn } from "@/lib/utils";

const ceiling = HARD_MMR_CEILING.toLocaleString("en-US");
const field = "mt-1 min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-fg sm:text-sm";

// A preview of two published rules for a new signup. Only the server
// sees linked account history, exceptions and actual registration status.
export function rankGuideMessage(raw: string, tier: number, maxMmr: number) {
  const text = raw.trim();
  if (text && !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) {
    return { tone: "error", text: "Use a whole number for MMR." };
  }
  const value = Number(text.replaceAll(",", ""));
  if (value > HARD_MMR_CEILING) {
    return { tone: "error", text: `This is above the league’s ${ceiling} MMR limit for new signups.` };
  }
  if (medalProvesIneligible(tier)) {
    return { tone: "review", text: "This medal needs admin approval for a new signup. Sign in and request a review in My account." };
  }
  const rank = clampMmrToRank(value, tier);
  if (text && rank.adjusted && rank.range) {
    return {
      tone: "review",
      text: `This MMR falls outside the ${formatMmrRange(rank.range)} range for ${rankMedalName(tier)}. Your linked medal may adjust your signup MMR.`,
    };
  }
  const soft = effectiveSoftMmrLimit(maxMmr);
  if (soft && value > soft) {
    return { tone: "review", text: `Within the MMR limit. An admin reviews players above ${soft.toLocaleString("en-US")} MMR before the draft.` };
  }
  if (text) {
    return { tone: "ok", text: tier > 0 ? "Both values are within the published limits." : "Within the MMR limit. Your medal also matters." };
  }
  if (tier > 0) {
    return { tone: "ok", text: "This medal is within the published limit. Add your MMR to check both." };
  }
  return null;
}

export function RankGuide({ maxMmr }: { maxMmr: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [mmr, setMmr] = useState("");
  const [tier, setTier] = useState(0);
  const message = rankGuideMessage(mmr, tier, maxMmr);
  return (
    <details
      className="group scroll-mt-20 border-t border-line-soft bg-linear-to-r from-info/[0.06] to-transparent"
      onToggle={event => {
        const guide = event.currentTarget;
        if (guide.open) guide.scrollIntoView({ block: "nearest", behavior: "instant" });
      }}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm font-medium text-info hover:bg-surface-2/40 [&::-webkit-details-marker]:hidden">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
          <path d="m8 12 3 3 5-6M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z" />
        </svg>
        Check my MMR and medal
        <span aria-hidden className="ml-auto text-lg group-open:rotate-45">+</span>
      </summary>
      <div className="grid gap-3 px-4 pb-4 text-sm md:grid-cols-[9rem_13rem_1fr] md:items-center">
        <label className="min-w-0 font-medium">
          Current MMR
          <input
            ref={input}
            inputMode="numeric"
            autoComplete="off"
            value={mmr}
            maxLength={12}
            onChange={event => setMmr(event.target.value)}
            placeholder="Optional"
            className={field}
          />
        </label>
        <div className="relative min-w-0">
          <label className="block font-medium">
            Current medal
            <select
              className={cn(field, tier > 0 && "pl-10")}
              value={tier}
              onChange={event => setTier(Number(event.target.value))}
            >
              <option value={0}>Unknown or unranked</option>
              {EDITABLE_RANK_TIERS.filter(value => value > 0).map(value => (
                <option key={value} value={value}>{rankMedalName(value)}</option>
              ))}
            </select>
          </label>
          {tier > 0 && <RankMedal rankTier={tier} size={24} className="pointer-events-none absolute bottom-2.5 left-2" />}
        </div>
        <div className="space-y-1">
          <p role="status" className={cn("font-medium", message?.tone === "error" ? "text-danger-soft" : message?.tone === "review" ? "text-accent" : "text-success")}>
            {message?.text}
          </p>
          {(mmr || tier > 0) && (
            <button type="button" className="min-h-11 text-sm font-medium text-info hover:underline"
              onClick={() => {
                setMmr("");
                setTier(0);
                input.current?.focus();
              }}>
              Reset check
            </button>
          )}
          <p className="text-xs leading-relaxed text-muted">Private guide for new signups. Nothing is saved. Final checks use your linked account.</p>
        </div>
      </div>
    </details>
  );
}
