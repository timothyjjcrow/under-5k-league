import {
  TEAM_LOGO_ENCODINGS,
  TEAM_LOGO_UPLOAD_MAX_BYTES,
  fitLogoSize,
} from "@/lib/team-logo-upload";

/**
 * Redraw a picture a captain chose into a small still PNG or WebP the server
 * accepts (team-logo-upload.ts). Runs in the browser, so a phone photo of any
 * size, a JPEG, a GIF (its first frame) or an SVG all leave as a few tens of
 * KB, and nothing the captain's file carried (metadata, scripts, animation)
 * survives the redraw.
 */
export type ShrunkTeamLogo = Blob | { error: "not-image" | "too-big" };

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawInto(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
): void {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
}

/** The picture at `side`, halved in steps: one jump from a 4000px photo
 *  to 256px skips most of its pixels and comes out jagged. */
function drawAt(image: HTMLImageElement, side: number): HTMLCanvasElement {
  const target = fitLogoSize(image.naturalWidth, image.naturalHeight, side);
  let source: CanvasImageSource = image;
  let width = image.naturalWidth || target.width;
  let height = image.naturalHeight || target.height;
  while (width > target.width * 2 && height > target.height * 2) {
    width = Math.max(target.width, Math.round(width / 2));
    height = Math.max(target.height, Math.round(height / 2));
    const step = canvasOf(width, height);
    drawInto(step, source);
    source = step;
  }
  const canvas = canvasOf(target.width, target.height);
  drawInto(canvas, source);
  return canvas;
}

export async function shrinkTeamLogo(file: Blob): Promise<ShrunkTeamLogo> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      return { error: "not-image" };
    }
    const drawn = new Map<number, HTMLCanvasElement>();
    let webp = true;
    for (const step of TEAM_LOGO_ENCODINGS) {
      if (step.type === "image/webp" && !webp) continue;
      let canvas = drawn.get(step.side);
      if (!canvas) {
        canvas = drawAt(image, step.side);
        drawn.set(step.side, canvas);
      }
      const blob = await toBlob(canvas, step.type, step.quality);
      if (!blob) continue;
      // A browser that can't write WebP hands back a PNG instead.
      if (blob.type !== step.type) {
        if (step.type === "image/webp") webp = false;
        continue;
      }
      if (blob.size <= TEAM_LOGO_UPLOAD_MAX_BYTES) return blob;
    }
    return { error: "too-big" };
  } finally {
    URL.revokeObjectURL(url);
  }
}
