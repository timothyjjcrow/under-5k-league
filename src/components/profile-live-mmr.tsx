import { AdminInhouseRatingEditor } from "@/components/admin-inhouse-rating-editor";
import { liveMmrView } from "@/lib/inhouse-rating";
import type { InhouseRatingRow } from "@/lib/inhouse-rating-service";

/** A fixed locale, so the server and every reader print "4,350". */
const MMR_FORMAT = new Intl.NumberFormat("en-US");

/**
 * A player's live MMR, the number their inhouse games use, on their profile
 * beside their links. The league keeps their signup MMR (the season card's).
 * With `canEdit` it carries the editor an admin has on the Inhouse tab.
 * Nothing renders for a visitor while there is no number to show.
 */
export function ProfileLiveMmr({
  row,
  canEdit,
}: {
  row: InhouseRatingRow;
  canEdit: boolean;
}) {
  const live = liveMmrView(row);
  if (!live && !canEdit) return null;
  return (
    <div data-testid="profile-live-mmr" className="min-w-0 text-sm text-muted">
      <p>
        <span className="font-medium text-fg">Live MMR</span>{" "}
        {live ? (
          <>
            <span className="font-semibold tabular-nums text-fg">
              {MMR_FORMAT.format(live.mmr)}
            </span>
            {` · ${live.note}`}
          </>
        ) : (
          "not set"
        )}
      </p>
      {canEdit ? (
        <AdminInhouseRatingEditor
          key={`${row.adminMmr}:${row.rankTier}:${row.rankTierManual}`}
          userId={row.id}
          name={row.name}
          adminMmr={row.adminMmr}
          rankTier={row.rankTier}
          rankTierManual={row.rankTierManual}
        />
      ) : null}
    </div>
  );
}
