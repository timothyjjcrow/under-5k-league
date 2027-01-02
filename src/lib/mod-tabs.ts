// The moderator's pages (/mod), in the order their tab bar shows them.
// src/app/mod renders them; staff-permissions.ts says what they may do there.

export const MOD_TABS = [
  {
    id: "todo",
    label: "To do",
    path: "/mod",
    subtitle: "Players waiting for an answer, and standin requests nobody has answered.",
  },
  {
    id: "people",
    label: "Teams & signups",
    path: "/mod/people",
    subtitle: "Team names, logos and captains, roster moves, and everyone's signup.",
  },
  {
    id: "players",
    label: "Bans & live MMR",
    path: "/mod/players",
    subtitle: "Ban or unban anyone, and set the live MMR their inhouses use.",
  },
  {
    id: "log",
    label: "Log",
    path: "/mod/log",
    subtitle: "What every moderator has done, newest first.",
  },
] as const;

export type ModTabId = (typeof MOD_TABS)[number]["id"];
