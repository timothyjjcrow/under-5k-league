import { recordTvEvent } from "@/lib/tv-counters";

// Best-effort audience feedback only. No session, request body, database
// or per-client state. Cross-site requests can't set the custom header.
export function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response(null, { status: 403 });
  const accepted = recordTvEvent(request.headers.get("x-tv-event"));
  return new Response(null, { status: accepted ? 204 : 400 });
}
