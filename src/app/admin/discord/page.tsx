import { Suspense } from "react";
import { CardSkeleton } from "@/components/ui";
import { loadAdminContext } from "@/components/admin/admin-context";
import { AdminFrame, AdminGateScreen } from "@/components/admin/admin-frame";
import { DiscordSection } from "@/components/admin/discord-controls";
import { AdminNews } from "@/components/admin/news-controls";
import { LiveStreamSection } from "@/components/admin/live-stream-controls";
import { AdminHighlights, type HighlightQuery } from "@/components/admin/highlight-controls";

export const metadata = { title: "Discord & news · Admin" };

// See /admin: Server Actions inherit this segment's function budget.
export const maxDuration = 60;

/**
 * Discord & news: the league's Discord setup (announcements, the #schedule
 * status card, the Standin role, and the year-round inhouse board, alerts
 * and ping role), Twitch streams, clip moderation and league news. These settings apply
 * across seasons.
 */
export default async function AdminDiscordPage({
  searchParams,
}: {
  searchParams: Promise<HighlightQuery & { newsPage?: string | string[] }>;
}) {
  const ctx = await loadAdminContext();
  if (ctx.gate !== "admin") return <AdminGateScreen gate={ctx.gate} path="/admin/discord" />;
  return (
    <AdminFrame tab="discord" counts={ctx.tabCounts} sections={ctx.sections}>
      {/* Streamed: Discord health has bounded network calls and must never
          hold up the rest of the page. */}
      <Suspense fallback={<CardSkeleton rows={6} />}>
        <DiscordSection />
      </Suspense>
      <Suspense fallback={<CardSkeleton rows={3} />}>
        <LiveStreamSection />
      </Suspense>
      <Suspense fallback={<CardSkeleton rows={3} />}>
        <AdminHighlights searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<CardSkeleton rows={4} />}>
        <AdminNews searchParams={searchParams} />
      </Suspense>
    </AdminFrame>
  );
}
