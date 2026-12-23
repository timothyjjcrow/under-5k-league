import { expect, it } from "vitest";
import { twitchPlayerUrl } from "./broadcast";

it.each(["us.ggd2l.com", "eu.ggd2l.com", "localhost"])(
  "binds a Twitch player to the page host %s",
  (host) => {
    const url = new URL(twitchPlayerUrl("caster_1", host));
    expect(url.origin).toBe("https://player.twitch.tv");
    expect([...url.searchParams]).toEqual([
      ["channel", "caster_1"],
      ["parent", host],
      ["autoplay", "true"],
    ]);
  },
);

it("cannot add another parent or change the player host through a channel name", () => {
  const url = new URL(twitchPlayerUrl("someone&parent=other.example", "us.ggd2l.com"));
  expect(url.origin).toBe("https://player.twitch.tv");
  expect(url.searchParams.getAll("parent")).toEqual(["us.ggd2l.com"]);
});
