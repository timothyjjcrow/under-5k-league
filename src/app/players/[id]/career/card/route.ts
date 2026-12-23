import { drawCareerCard } from "@/components/career-card-art";
import { careerView, loadCareer } from "@/lib/career-data";
import { missingImage, playerImage } from "@/lib/player-image";
import { singleSearchParam } from "@/lib/search-params";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const values = new URL(request.url).searchParams.getAll("season");
  const seasonId = singleSearchParam(values.length > 1 ? values : values[0]);
  if (!id || id.length > 128 || seasonId === null || (seasonId && seasonId.length > 128)) return missingImage();
  return playerImage({ kind: "career", id, seasonId }, async signup => {
    const data = await loadCareer(id, signup);
    const view = data && careerView(data, seasonId);
    return view ? drawCareerCard(view) : "missing";
  });
}
