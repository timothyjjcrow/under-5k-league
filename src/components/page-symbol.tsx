// A single set of wayfinding symbols for Explore and league search.
const paths: Record<string, string> = {
  watch: "M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM10 8l5 3-5 3zM8 21h8",
  home: "M3 11 12 3l9 8v10h-6v-7H9v7H3z",
  players: "M8 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM2 21v-2a6 6 0 0 1 12 0v2M16 5h6m-6 4h6m-5 4h5",
  teams: "M12 3 3 6v5c0 5 4 8 9 11 5-3 9-6 9-11V6ZM8 12l3 3 5-6",
  schedule: "M3 6h18v15H3zM3 10h18M7 3v5m10-5v5m-9 7 3 3 5-5",
  inhouse: "M3 3l4 1 12 12-3 3L4 7ZM14 21l7-7m-3 4 3 3M3 21l6-6m-4-1 5 5M15 9l5-5m-4 0h4v4",
  scrims: "M2 7h16l-4-4m4 4-4 4M22 17H6l4 4m-4-4 4-4",
  standins: "M9 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM2 21v-1a7 7 0 0 1 11-6m5-1v8m-4-4h8",
  pickem: "M4 3h16v18H4zM8 12l3 3 5-6",
  fantasy: "M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z",
  leaders: "M3 21V11h6v10M9 21V4h6v17m0 0v-7h6v7zM3 21h18",
  meta: "M12 3 3 6l1 11 5 4 1-8-4-3m6-7 9 3-1 11-5 4-1-8 4-3M12 3v6",
  records: "M6 3h12v5a6 6 0 0 1-12 0zM6 5H2c0 5 1 7 5 7M18 5h4c0 5-1 7-5 7m-5 2v6m-5 1h10",
  news: "M5 4h16v15a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8h3v11m4-11h8m-8 4h8m-8 4h5",
  rules: "M12 6C9 4 6 4 2 4v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2v15",
  "how-it-works": "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3h.01",
  seasons: "M3 4v6h6M3 10a9 9 0 1 1 1 7m8-10v6l4 2",
  captains: "M4 21V3m0 1h14l-3 5 3 5H4",
  "hall-of-fame": "M2 6l5 5 5-8 5 8 5-5-2 12H4ZM5 21h14",
  draft: "M3 21h11M8 4l4-3 6 7-4 4zM5 7l9 10m-6-6 4-4m0 4 9 10",
  admin: "M4 6h6m5 0h5M4 12h11m4 0h1M4 18h2m5 0h9M10 4h4v4h-4zm5 6h4v4h-4zm-9 6h4v4H6z",
};

export function PageSymbol({ href }: { href: string }) {
  const name = href.startsWith("/players/compare") || href.startsWith("/teams?compare=")
    ? "scrims" : href.split(/[/?#]/)[1] || "home";
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none"
      className="shrink-0" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
      <path d={paths[name] ?? "M4 4h16v16H4zM4 10h16M10 10v10"} />
    </svg>
  );
}
