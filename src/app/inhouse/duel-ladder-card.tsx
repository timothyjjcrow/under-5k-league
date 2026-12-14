import { LadderTable } from "./ladder-search";
import Link from "@/components/app-link";
import {
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  textLink,
} from "@/components/ui";
import { loadDuelLadder } from "@/lib/inhouse-duel-service";
import { PROVISIONAL_GAMES } from "@/lib/inhouse-stats";

const count = new Intl.NumberFormat("en-US");

/**
 * The 1v1 mid leaderboard (docs/features/inhouse-duels.md): its own Elo,
 * derived from every completed 1v1 (loadDuelLadder, memoized on the latest
 * result), never the 5v5 ladder's. Ranked players first, provisional ones
 * (under PROVISIONAL_GAMES 1v1s) after them, unranked. Streamed in its own
 * Suspense on /inhouse, after the 5v5 ladder.
 */
export async function DuelLadderCard({ meId }: { meId: string | null }) {
  const { ranked, provisional } = await loadDuelLadder();
  const rows = [...ranked, ...provisional];
  return (
    <Card className="overflow-clip">
      <CardHeader
        headingLevel={2}
        prominent
        title="1v1 mid leaderboard"
        action={
          <Link href="/inhouse/history/duels" className={textLink("text-sm")}>
            1v1 results
          </Link>
        }
        subtitle={
          rows.length > 0
            ? `${count.format(rows.length)} players · ${count.format(ranked.length)} ranked · its own Elo, apart from the 5v5 ladder`
            : "Its own Elo, apart from the 5v5 ladder"
        }
      />
      <CardBody className="p-0">
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              inline
              title="No 1v1s recorded yet."
              description="Win one to top this board."
            />
          </div>
        ) : (
          <LadderTable
            mode="duel"
            rows={rows}
            rankedCount={ranked.length}
            meId={meId}
          />
        )}
        <p className="border-t border-line px-4 py-2 text-xs text-muted sm:px-5">
          Everyone starts at 1,000. A rank shows after {PROVISIONAL_GAMES} 1v1s.
        </p>
      </CardBody>
    </Card>
  );
}
