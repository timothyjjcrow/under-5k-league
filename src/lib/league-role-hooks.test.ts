import { describe, expect, it } from "vitest";
import {
  sourceFile,
  sourceFiles,
  stripLineComments,
} from "../../test/support/source-files";

// SOURCE GUARDS for the Discord roles the site keeps (Standin and Captain,
// through discord-league-roles.ts over league-role-service.ts). The
// automatic passes only run where something calls them, and nothing fails
// when a call site goes missing: the roles just drift until an admin presses
// Sync. test/integration/standin-role.itest.ts and captain-role.itest.ts
// drive the actions, the auction's last sale and the passes themselves;
// these pin the two sites a behavioural test can't reach (the worker step
// and the OAuth callback's default deps) and the shape of the rest.

/** One top-level function's text, from its declaration to the next one. */
function fn(src: string, name: string): string {
  const at = src.search(new RegExp(`\\n(export )?(async )?function ${name}\\b`));
  if (at === -1) return "";
  const rest = src.slice(at + 1);
  const next = rest.search(/\n(export |async function |function |const |type )/);
  return next === -1 ? rest : rest.slice(0, next);
}

const code = (path: string) => stripLineComments(sourceFile(path).text);

describe("every kept role runs wherever one does", () => {
  it("refreshLeagueRoles and the worker's look cover Standin and Captain", () => {
    const src = code("src/lib/discord-league-roles.ts");
    expect(fn(src, "refreshLeagueRoles")).toMatch(
      /refreshStandinRole\(options\),\s*refreshCaptainRole\(options\)/,
    );
    expect(fn(src, "syncLeagueRolesFromWorker")).toContain(
      "[syncStandinRoleFromWorker, syncCaptainRoleFromWorker]",
    );
  });

  it("no hook calls one role's pass on its own", () => {
    const hooks = sourceFiles("src/**/*.{ts,tsx}", 300).filter(
      (f) =>
        !f.path.startsWith("src/lib/discord-league-roles.ts") &&
        !/-role-service\.ts$/.test(f.path) &&
        !f.path.endsWith(".test.ts") &&
        /\b(refresh(Standin|Captain)Role|sync(Standin|Captain)RoleFromWorker)\(/.test(
          stripLineComments(f.text),
        ),
    );
    expect(hooks.map((f) => f.path)).toEqual([]);
  });
});

describe("who runs the automatic role passes", () => {
  it("every admin action, through refresh() and refreshGames()", () => {
    const src = code("src/app/actions/admin-shared.ts");
    expect(fn(src, "refresh")).toContain("refreshLeagueRoles()");
    expect(fn(src, "refreshGames")).toContain("refreshLeagueRoles()");
  });

  it("the player actions, through registration.ts's refresh()", () => {
    const src = code("src/app/actions/registration.ts");
    expect(fn(src, "refresh")).toContain("refreshLeagueRoles()");
  });

  it("the auction's completion, whichever request closes the last lot", () => {
    const src = code("src/lib/draft-service.ts");
    expect(fn(src, "announceDraftComplete")).toContain("refreshLeagueRoles()");
  });

  it("the Discord link callback, for the new account, skipping the absentee wait", () => {
    const src = code("src/lib/discord-link-service.ts");
    expect(src).toMatch(
      /syncLeagueRoles: \(discordId\) =>\s*refreshLeagueRoles\(\{ retryNow: \[discordId\] \}\)/,
    );
    expect(fn(src, "handleDiscordCallback")).toContain(
      "deps.syncLeagueRoles?.(profile.discordId)",
    );
  });

  it("the worker, after the import or lot that may change the season", () => {
    const src = code("src/lib/result-sync-service.ts");
    expect(src).toMatch(
      /syncLeagueRolesFromWorker\(\s*league\.imported > 0 \|\| draft\.advanced \|\| playoff,/,
    );
  });
});

describe("how the kept roles reach Discord", () => {
  it("only through discord-roles.ts's setStandinRole and setCaptainRole, never a raw request", () => {
    for (const path of [
      "src/lib/league-role-service.ts",
      "src/lib/standin-role-service.ts",
      "src/lib/captain-role-service.ts",
      "src/lib/discord-league-roles.ts",
    ]) {
      expect(code(path), path).not.toMatch(/\bfetch\(/);
    }
    expect(code("src/lib/standin-role-service.ts")).toContain("write: setStandinRole,");
    expect(code("src/lib/captain-role-service.ts")).toContain("write: setCaptainRole,");
    // And no other file writes a role or names its ledger.
    const writers = sourceFiles("src/**/*.{ts,tsx}", 300).filter(
      (f) =>
        ![
          "src/lib/standin-role-service.ts",
          "src/lib/captain-role-service.ts",
          "src/lib/discord-roles.ts",
          "src/lib/settings.ts",
        ].includes(f.path) &&
        /set(Standin|Captain)Role\(|(STANDIN|CAPTAIN)_ROLE_STATE/.test(
          stripLineComments(f.text),
        ),
    );
    expect(writers.map((f) => f.path)).toEqual([]);
  });

  it("is off wherever Discord writes are", () => {
    const roles = code("src/lib/discord-roles.ts");
    for (const config of ["getStandinRoleConfig", "getCaptainRoleConfig"]) {
      expect(fn(roles, config), config).toContain(
        "if (!discordMutationsAllowed()) return null;",
      );
    }
  });
});
