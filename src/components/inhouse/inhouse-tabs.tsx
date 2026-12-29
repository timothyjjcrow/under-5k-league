"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ViewTabList,
  ViewTabs,
  useViewTab,
  type ViewTab,
} from "@/components/view-tabs";
import { buttonClasses } from "@/components/ui";
import type { InhouseGameStatus } from "@/lib/inhouse-room-view";
import { cn } from "@/lib/utils";
import { ElapsedClock, SecondsClock } from "@/components/inhouse/clocks";
import { returnToStage } from "@/components/inhouse/shared";

/** The tab the live room is in; the others are the page's quieter parts. */
export const INHOUSE_ROOM_TAB = "queue";

/** The viewer's own game for the bar, and the room's server clock offset. */
type ReportedGame = InhouseGameStatus & { offsetMs: number };

const Ctx = createContext<{
  report: (game: ReportedGame | null) => void;
  open: () => void;
} | null>(null);

/**
 * For the room (null outside the page's tabs): report the viewer's game, and
 * open the room's tab, which a stage that needs them does.
 */
export function useInhouseTabs() {
  return useContext(Ctx);
}

/**
 * /inhouse as five tabs (Tim, 2026-12-28): the queue and the game it turns
 * into, then Play later, the ladders, the results and the setup help. The
 * room stays mounted on every tab, so its polling, bell, alerts and one-tap
 * join never stop. A match found opens its tab by itself, and while the
 * viewer is in a game the other tabs carry a bar with its step and clock.
 */
export function InhouseTabs({
  tabs,
  initial,
  children,
}: {
  tabs: ViewTab[];
  initial?: string;
  children: ReactNode;
}) {
  const [game, setGame] = useState<ReportedGame | null>(null);
  // Every poll reports; only a real change repaints the tabs.
  const report = useCallback((next: ReportedGame | null) => {
    setGame((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);
  const inGame = game !== null;
  const named = useMemo(
    () =>
      tabs.map((tab) =>
        tab.key === INHOUSE_ROOM_TAB && inGame ? { ...tab, label: "Game" } : tab,
      ),
    [tabs, inGame],
  );
  return (
    <ViewTabs page tabs={named} initial={initial}>
      <RoomBridge report={report}>
        <GameBar game={game} />
        {children}
      </RoomBridge>
    </ViewTabs>
  );
}

function RoomBridge({
  report,
  children,
}: {
  report: (game: ReportedGame | null) => void;
  children: ReactNode;
}) {
  const [selected, pick] = useViewTab();
  const shown = useRef(selected);
  useEffect(() => {
    shown.current = selected;
  }, [selected]);
  const value = useMemo(
    () => ({
      report,
      open: () => {
        if (shown.current !== INHOUSE_ROOM_TAB) pick(INHOUSE_ROOM_TAB);
      },
    }),
    [report, pick],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function InhouseTabList({ className }: { className?: string }) {
  return (
    <ViewTabList
      wide
      label="Inhouse"
      className={cn(
        "max-sm:justify-between [&_button]:min-h-11 max-sm:[&_button]:flex-auto max-sm:[&_button]:px-1 max-sm:[&_button]:text-sm sm:[&_button]:px-3.5",
        className,
      )}
    />
  );
}

function GameBar({ game }: { game: ReportedGame | null }) {
  const [selected, pick] = useViewTab();
  if (!game || selected === INHOUSE_ROOM_TAB) return null;
  return (
    <div
      role="region"
      aria-label="Your game"
      data-inhouse-clock-bar="tabs"
      className={cn(
        "fixed inset-x-0 top-16 z-20 border-b bg-bg/95 backdrop-blur",
        game.urgent ? "border-accent" : "border-line",
      )}
    >
      <div className="mx-auto flex h-11 w-full max-w-7xl items-center justify-between gap-3 px-4 text-sm sm:px-6 lg:px-8">
        <span className={cn("min-w-0 truncate font-semibold", game.urgent && "text-accent")}>
          {game.text}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          {game.endsAtMs != null ? (
            <SecondsClock
              endsAtMs={game.endsAtMs}
              offsetMs={game.offsetMs}
              urgentAt={10}
              label={(s) => `${s} seconds left`}
            />
          ) : (
            <ElapsedClock startedAtMs={game.startedAtMs} offsetMs={game.offsetMs} />
          )}
          <button
            type="button"
            className={buttonClasses(game.urgent ? "accent" : "secondary", "sm")}
            onClick={() => {
              pick(INHOUSE_ROOM_TAB);
              if (game.lobbyId) returnToStage(game.lobbyId);
            }}
          >
            Back to game
          </button>
        </span>
      </div>
    </div>
  );
}
