import { describe, expect, it } from "vitest";
import {
  sourceFile,
  stripLineComments,
} from "../../../test/support/source-files";

// SOURCE GUARD: vitest runs without jsdom, so the setup card's "your side"
// line (Tim, 2026-10-18) is checked in its source. Its words come from the
// tested pure inhouseViewerSideLine, fed the game's own teams and the bot
// panel's seat for the viewer, and it sits straight under the card's heading
// so a phone shows it on the first screen of the Set up stage.
describe("GameSetupCard's side line (source)", () => {
  const code = stripLineComments(
    sourceFile("src/components/inhouse/game-setup-card.tsx").text,
  );

  it("words it through inhouseViewerSideLine, from the game's teams and the panel's seat", () => {
    expect(code).toMatch(
      /inhouseViewerSideLine\(\{\s*status: lobby\.status,\s*myTeam: me\.myTeam,\s*teams: lobby\.teams,\s*seat: viewerSeat,\s*\}\)/,
    );
    expect(code).toMatch(
      /const \[viewerSeat, setViewerSeat\] = useState<LobbySeat \| null>\(null\);/,
    );
    // The panel (always mounted, even when hidden) reports the seat.
    expect(code).toMatch(
      /<DotaLobbyControls\s[^]*?onViewerSeat=\{setViewerSeat\}/,
    );
    expect(code).toMatch(
      /<p className="min-w-0 break-words text-sm font-semibold text-fg">\s*\{sideLine\.text\}\s*<\/p>/,
    );
    // Only through the helper: no side wording of the card's own.
    expect(code).not.toMatch(/take (?:any|a) (?:Radiant|Dire|\$\{)/);
  });

  it("names it for assistive tech and puts it under the heading, above the bot panel", () => {
    expect(code).toMatch(/\{sideLine \? \(\s*<div\s+role="status"\s+aria-label="Your side"/);
    // The heading is the stage's own (ready-view.tsx), above this card.
    const stage = stripLineComments(
      sourceFile("src/components/inhouse/ready-view.tsx").text,
    );
    const heading = stage.indexOf("Get into the Dota lobby");
    const line = code.indexOf('aria-label="Your side"');
    const panel = code.indexOf("<DotaLobbyControls");
    expect(heading).toBeGreaterThan(-1);
    expect(stage.indexOf("<GameSetupCard")).toBeGreaterThan(heading);
    expect(panel).toBeGreaterThan(line);
    // One line, one name.
    expect(code.match(/aria-label="Your side"/g)).toHaveLength(1);
  });
});

// SOURCE GUARD: while the bot's first answer is on the way the card shows
// one line, never the by-hand steps (they flashed "create a lobby, set the
// ticket" at every player before the bot's panel folded them away). The
// choice is the tested inhouseSetupPath's.
describe("GameSetupCard's path while it asks the bot (source)", () => {
  const code = stripLineComments(
    sourceFile("src/components/inhouse/game-setup-card.tsx").text,
  );

  it("picks its path only through inhouseSetupPath", () => {
    expect(code).toMatch(
      /const path = inhouseSetupPath\(\{ bot, handHosted \}\);/,
    );
    expect(code).toMatch(/const byHand = path === "hand";/);
  });

  it("shows no by-hand step while checking", () => {
    const checking = code.indexOf('path === "checking" ? (');
    const bot = code.indexOf(") : byHand ? (", checking);
    expect(checking).toBeGreaterThan(-1);
    expect(bot).toBeGreaterThan(checking);
    const branch = code.slice(checking, bot);
    expect(branch).toContain("Checking the lobby bot…");
    expect(branch).not.toMatch(/handSteps|manualStart/);
  });
});
