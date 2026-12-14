"use client";

import { useEffect, useState } from "react";
import { offerLinkCopy } from "@/components/manual-link";
import { standinMessage, type StandinShare } from "./standin-message";
import { pushToast } from "@/components/toaster";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "@/components/ui";
import { standinOfferPath } from "@/lib/standin-offer";
import { cn } from "@/lib/utils";
import {
  STANDIN_GAME_COOKIE,
  STANDIN_GAME_MAX_AGE_SECONDS,
  standinGameValue,
} from "@/lib/standin-game";

// A game's shared standin link (standinOfferPath): the button that copies it,
// and the pieces of the Standins page it opens on. Opening it adds nobody:
// the page's accept card has the one Accept button (Tim, 2026-11-21).

/**
 * Copies a game's standin link: it opens the Standins page on this game's
 * accept card, where a standin taps Accept to go on the list. The address comes
 * from `window.location.origin` at click time, so a preview, a custom domain
 * and localhost each copy themselves.
 */
export function CopyStandinLink({
  matchId,
  teamId,
  variant = "ghost",
  size = "sm",
  className,
  game,
}: {
  matchId: string;
  teamId: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  game?: StandinShare;
}) {
  const [copied, setCopied] = useState(false);
  const link = (
    <button
      type="button"
      className={buttonClasses(variant, size, cn(game && "min-h-10 max-sm:px-2 max-sm:text-xs", className))}
      onClick={async () => {
        const url = `${window.location.origin}${standinOfferPath(matchId, teamId)}`;
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          pushToast(
            "success",
            "Link copied. A standin can open it and tap Accept to join the captain’s list.",
          );
          setTimeout(() => setCopied(false), 2500);
        } catch {
          // Clipboard access is permission-gated; never claim a copy that
          // didn't happen.
          setCopied(false);
          offerLinkCopy(url);
        }
      }}
    >
      {game ? null : <span aria-hidden>{copied ? "✓" : "🔗"}</span>}
      {copied ? "Copied!" : "Copy standin link"}
    </button>
  );
  if (!game) return link;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {link}
      <CopyStandinMessage
        key={`${matchId}-${teamId}-${game.kickoffMs}-${game.seats}`}
        matchId={matchId}
        teamId={teamId}
        game={game}
      />
    </div>
  );
}

function CopyStandinMessage({
  matchId,
  teamId,
  game,
}: {
  matchId: string;
  teamId: string;
  game: StandinShare;
}) {
  const [manual, setManual] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <>
      <button
        type="button"
        className={buttonClasses("secondary", "sm", "min-h-10 max-sm:px-2 max-sm:text-xs")}
        onClick={async () => {
          const draft = standinMessage(game, window.location.origin, matchId, teamId);
          try {
            await navigator.clipboard.writeText(draft);
            setManual("");
            setCopied(true);
            window.setTimeout(() => setCopied(false), 3000);
          } catch {
            setCopied(false);
            setManual(draft);
          }
        }}
      >
        Copy for Discord
      </button>
      <span role="status" className={copied ? "text-xs text-success" : "sr-only"}>
        {copied ? "Message copied with kickoff and link. Nothing sent." : null}
      </span>
      {manual ? (
        <label className="w-full text-sm">
          <span role="alert">Clipboard unavailable. Select and copy the Discord message below.</span>
          <textarea
            readOnly
            value={manual}
            rows={5}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            className="mt-1 block w-full rounded-lg border border-line bg-bg p-2 text-base"
          />
        </label>
      ) : null}
    </>
  );
}

/**
 * "Register as a standin" on a game, for a signed-in visitor with no signup:
 * it goes to the signup on /me, and remembers this game on the way (a cookie
 * for STANDIN_GAME_MAX_AGE_SECONDS), so the signup's own submit also puts
 * them on this game's list. The cookie survives the Discord step, which
 * leaves the site and comes back. A plain link: if the cookie can't be set
 * they still reach the signup, and the game is one tap from there.
 */
export function RegisterForStandinGame({
  matchId,
  teamId,
  scheduleRevision,
  className,
}: {
  matchId: string;
  teamId: string;
  scheduleRevision: number;
  className?: string;
}) {
  return (
    <a
      href="/me#profile-signup"
      className={buttonClasses("accent", "md", className)}
      onClick={() => {
        const value = standinGameValue({ matchId, teamId, scheduleRevision });
        if (!value) return;
        try {
          document.cookie = `${STANDIN_GAME_COOKIE}=${value}; path=/; max-age=${STANDIN_GAME_MAX_AGE_SECONDS}; samesite=lax`;
        } catch {
          // Cookies blocked: the signup still works, without the shortcut.
        }
      }}
    >
      Register as a standin to play
    </a>
  );
}

/**
 * A link to one game (`/standins?match=`) opens on it: the captain's cover
 * card when they have one, else the game on the list, whichever of `ids`
 * is on the page first. The captain's section streams in, so it watches the
 * page for a few seconds rather than looking once; it scrolls at most once
 * and stops at the first scroll the reader makes themselves.
 */
export function ScrollToStandinGame({ ids }: { ids: string[] }) {
  const key = ids.join(" ");
  useEffect(() => {
    const wanted = key.split(" ");
    let done = false;
    const find = () =>
      wanted.map((id) => document.getElementById(id)).find(Boolean) ?? null;
    const go = () => {
      if (done) return;
      const el = find();
      if (!el) return;
      done = true;
      el.scrollIntoView({ block: "start" });
      stop();
    };
    const observer = new MutationObserver(go);
    const quit = () => {
      done = true;
      stop();
    };
    const timer = window.setTimeout(quit, 5000);
    function stop() {
      observer.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener("wheel", quit);
      window.removeEventListener("touchmove", quit);
    }
    window.addEventListener("wheel", quit, { passive: true });
    window.addEventListener("touchmove", quit, { passive: true });
    observer.observe(document.body, { childList: true, subtree: true });
    go();
    return stop;
  }, [key]);
  return null;
}
