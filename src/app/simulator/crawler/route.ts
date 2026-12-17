// Only the scenario crawler rewrite in next.config.ts targets this route.
// A shared score URL must always render normally for people and link previews.
export function GET() {
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "private, no-store",
      "Vary": "User-Agent",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
