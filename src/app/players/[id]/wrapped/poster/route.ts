import { drawWrappedPoster } from "@/components/wrapped-poster";
import { missingImage, playerImage } from "@/lib/player-image";
import { loadWrapped } from "@/lib/wrapped-data";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const season = query.get("season");
  const slide = query.get("slide");
  if (!id || id.length > 128 || !season || season.length > 128 || !slide || !/^[a-z-]{1,40}$/.test(slide) ||
      query.getAll("season").length !== 1 || query.getAll("slide").length !== 1) return missingImage();
  return playerImage({ kind: "wrapped", id, seasonId: season, slide }, async signup => {
    const wrapped = await loadWrapped(id, season, signup);
    const item = wrapped?.story.slides.find(s => s.slug === slide);
    return wrapped && item ? drawWrappedPoster(wrapped.story, item) : "missing";
  });
}
