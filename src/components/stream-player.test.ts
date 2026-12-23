import { describe, expect, it } from "vitest";
import { sourceFile, sourceFiles, stripLineComments } from "../../test/support/source-files";

describe("the match stream player", () => {
  const player = stripLineComments(
    sourceFile("src/components/stream-player.tsx").text,
  );

  it("is the only third-party frame alongside the local OBS preview", () => {
    const files = sourceFiles("src/**/*.tsx", 80);
    const framed = files
      .filter((f) => /<iframe\b/i.test(stripLineComments(f.text)))
      .map((f) => f.path);
    expect(framed.sort()).toEqual([
      "src/components/overlay-source.tsx",
      "src/components/stream-player.tsx",
    ]);
  });

  it("embeds only a read-only public overlay from this site", () => {
    const source = stripLineComments(sourceFile("src/components/overlay-source.tsx").text);
    expect(source).toContain("const path = overlayPath(matchId, widget, settings)");
    expect(source).toContain('const embedded = path + (path.includes("?") ? "&" : "?") + "embed=1"');
    expect(source).toContain('active && matchId !== "channel" && <iframe');
    expect(source).toContain("src={embedded}");
    expect(source).toContain('inert tabIndex={-1} referrerPolicy="no-referrer"');
  });

  it("loads Twitch only after a click and only for a channel still covering this match", () => {
    expect(player).toContain("twitchPlayerUrl(login, window.location.hostname)");
    expect(player).toContain("channels.find(({ login }) => login === playing?.login)");
    expect(player).toContain("fits && current && playing");
    expect(player).toContain('rel="noreferrer"');
  });
});
