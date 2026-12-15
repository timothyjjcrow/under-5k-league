import { describe, expect, it } from "vitest";
import { sourceFile, sourceFiles, stripLineComments } from "../../test/support/source-files";

describe("the match stream player", () => {
  const player = stripLineComments(
    sourceFile("src/components/stream-player.tsx").text,
  );

  it("is the app's only iframe", () => {
    const files = sourceFiles("src/**/*.tsx", 80);
    const framed = files
      .filter((f) => /<iframe\b/i.test(stripLineComments(f.text)))
      .map((f) => f.path);
    expect(framed).toEqual(["src/components/stream-player.tsx"]);
  });

  it("loads Twitch only after a click and only for a channel still covering this match", () => {
    expect(player).toContain("twitchPlayerUrl(login, window.location.hostname)");
    expect(player).toContain("channels.find(({ login }) => login === playing?.login)");
    expect(player).toContain("fits && current && playing");
    expect(player).toContain('rel="noreferrer"');
  });
});
