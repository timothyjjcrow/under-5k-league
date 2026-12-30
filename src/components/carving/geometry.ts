/** Where a 2:1 picture lands in a box under CSS `background-size: cover` and a
 * percentage position, so the live drawing sits exactly on the still. */
export function coverRect(width: number, height: number, position: string) {
  const [left, top] = position.split(" ").map((part) => parseFloat(part) / 100);
  const w = Math.max(width, height * 2);
  const h = w / 2;
  return { x: (width - w) * left, y: (height - h) * top, w, h };
}
export type Rect = ReturnType<typeof coverRect>;

/** Sharpness of the drawing, from full down. Below the last one a device gets
 * the still picture instead. */
export const SHARPNESS = [1, 0.7, 0.5] as const;
const SAMPLE = 24;
const SLOW_MS = 52;

/** Watches how long the frames really take and says when to draw less. The
 * loop asks for about 30 a second; a run averaging under 20 is a device that
 * can't keep up, so it steps down, then gives up. */
export function createPacer() {
  let level = 0;
  let total = 0;
  let count = 0;
  return {
    /** The sharpness to draw at, or null once the still should take over. */
    get sharpness(): number | null {
      return SHARPNESS[level] ?? null;
    },
    frame(ms: number) {
      // One long gap is a busy page or a sleeping laptop, not a slow drawing.
      if (ms > 400) return;
      total += ms;
      if (++count < SAMPLE) return;
      if (total / count > SLOW_MS) level++;
      total = count = 0;
    },
  };
}

/** Pixels for the drawing: sharp enough for the screen, bounded on 4K. */
export function backingSize(width: number, height: number, ratio: number, sharpness: number) {
  const most = Math.sqrt(2_600_000 / (width * height));
  const scale = Math.min(ratio, 2, most) * sharpness;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
