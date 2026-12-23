"use client";

import type { ReactNode } from "react";
import { NameFilter, useNameFilter } from "./name-filter";

/** The server sends the public names and rendered rows, never the snapshot. */
export function DraftRosters({ teams, children }: {
  teams: { id: string; names: string[]; mine: boolean; row: ReactNode }[];
  children: ReactNode;
}) {
  const filter = useNameFilter();
  const visible = teams.length <= 1 ? teams : teams.filter((team) =>
    filter.mine ? team.mine : team.names.some(filter.matches),
  );
  if (!teams.length) {
    return <p className="p-4 text-sm text-muted">Rosters will appear as captains are assigned.</p>;
  }
  return (
    <>
      {teams.length > 1 ? (
        <div className="p-3 sm:px-4">
          <NameFilter
            filter={filter}
            label="Team or player"
            mineLabel={teams.some((team) => team.mine) ? "My team" : undefined}
            result={visible.length
              ? `Showing ${visible.length} of ${teams.length} teams`
              : "No matching rosters. Try a different name or check the draft room for recent picks."}
          />
        </div>
      ) : null}
      {visible.length ? (
        <table className="w-full table-fixed text-sm">
          {children}
          {visible.map((team) => (
            <tbody key={team.id} className="border-t border-line-soft">{team.row}</tbody>
          ))}
        </table>
      ) : null}
    </>
  );
}
