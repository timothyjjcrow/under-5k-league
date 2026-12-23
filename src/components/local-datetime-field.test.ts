import { describe, expect, it } from "vitest";
import { sourceFiles } from "../../test/support/source-files";

/**
 * The hidden epoch field beside the box belongs to the browser, never React.
 *
 * `<LocalDatetimeField>` writes the chosen instant into a hidden input from
 * native listeners. A hidden input's value IS its default value, so a
 * `defaultValue` (or `value`) prop makes React write it back on every redraw
 * of the parent: the instant vanishes while the box still shows the time. The
 * reschedule picker reads it on "+ Add time", so a captain who set the box,
 * then tapped a quick pick or typed the note, got "Pick a date and time
 * first." on every press. No unit test renders a DOM here (no jsdom), so this
 * guard reads the source; `e2e-mid/schedule.spec.ts` drives the real order.
 */
const [field] = sourceFiles("src/components/local-datetime-field.tsx", 1);

/** Every `<input …/>` in the field whose type is hidden. */
function hiddenInputs(text: string): string[] {
  return (text.match(/<input\b[^>]*?\/>/g) ?? []).filter((tag) =>
    tag.includes('type="hidden"'),
  );
}

describe("LocalDatetimeField's hidden epoch input", () => {
  const hidden = hiddenInputs(field.text);

  it("finds the hidden input it is supposed to be guarding", () => {
    // One, shared by the viewer's-clock and league-clock boxes. Finding none
    // would pass the check below by default.
    expect(hidden.length).toBeGreaterThanOrEqual(1);
  });

  it("gives React no value to write back over the synced instant", () => {
    const owned = hidden.filter((tag) => /\b(?:defaultValue|value)=/.test(tag));
    expect(owned).toEqual([]);
  });
});
