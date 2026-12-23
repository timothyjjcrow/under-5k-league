import { adminTab } from "@/lib/admin-tabs";
import { listPage } from "@/lib/list-page";
import { randomUUID } from "node:crypto";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import {
  createNewsPost,
  deleteNewsPost,
  toggleNewsPin,
  updateNewsPost,
} from "@/app/actions/news";
import { newsDiscordCopy, parseWeeklyNewsId, type NewsDiscordCopy } from "@/lib/news";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { LocalTime } from "@/components/local-time";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { CardBody, buttonClasses } from "@/components/ui";
import { getWebhookUrl } from "@/lib/discord";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { resolveSiteUrl } from "@/lib/site-url";
import { newsVersion } from "@/lib/news-version";
import { NewsEditor } from "./news-editor";
import { AdminSection } from "@/components/admin/admin-section";

type NewsPostRow = {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  createdAt: Date;
  author: { name: string } | null;
  discord: NewsDiscordCopy;
};

export async function AdminNews({
  searchParams,
}: {
  searchParams: Promise<{ newsPage?: string | string[] }>;
}) {
  const page = listPage((await searchParams).newsPage);
  const results = await prisma.newsPost.findMany({
    include: { author: { select: { name: true } } },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * 20,
    take: 21,
  });
  // Async server component: rendered once per request, so Date.now() has no
  // re-render to disagree with.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  // The stored Discord message id never goes to the client; the card only
  // needs to know which state the copy is in.
  const posts: NewsPostRow[] = results
    .slice(0, 20)
    .map(({ discordMessageId, ...post }) => ({
      ...post,
      discord: newsDiscordCopy(discordMessageId, nowMs),
    }));
  return (
    <div className="space-y-3">
      <NewsControls
        posts={posts}
        connected={discordMutationsAllowed() && !!(await getWebhookUrl())}
      />
      {/* Only with somewhere to go: an empty nav still took space-y's gap. */}
      {page > 1 || results.length > 20 ? (
        <nav aria-label="Admin news pages" className="flex gap-3 text-sm">
          {page > 1 ? (
            <Link
              href={`${adminTab("discord").path}?newsPage=${page - 1}#adm-news`}
              className={buttonClasses("secondary", "sm")}
            >
              ← Newer posts
            </Link>
          ) : null}
          {results.length > 20 ? (
            <Link
              href={`${adminTab("discord").path}?newsPage=${page + 1}#adm-news`}
              className={buttonClasses("secondary", "sm")}
            >
              Older posts →
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

function NewsControls({
  posts,
  connected,
}: {
  posts: NewsPostRow[];
  connected: boolean;
}) {
  const newsUrl = `${resolveSiteUrl()}/news`;
  return (
    <AdminSection
      id="adm-news"
      title="League news"
      subtitle="The weekly newsletter and announcements on Home and News."
    >
      <CardBody className="space-y-4">
        <p className="text-sm text-muted">
          Once the week’s results are final, the AI writer reviews the games
          and public Discord discussion. After the newsletter passes its checks
          and goes live, the bot shares a link in #community-content without
          pings. Edit an issue below to correct it or retry a missing link.
        </p>
        <ActionForm action={createNewsPost} className="space-y-3">
          <input type="hidden" name="requestId" value={randomUUID()} />
          <NewsEditor connected={connected} newsUrl={newsUrl} />
        </ActionForm>

        {posts.length > 0 && (
          <ul className="divide-y divide-line/50 border-t border-line/70">
            {posts.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-2 py-2.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {p.pinned ? "📌 " : ""}
                    {p.title}
                  </span>
                  <span className="block text-xs text-muted">
                    <LocalTime
                      ts={p.createdAt.getTime()}
                      variant="short"
                      initial={formatLeagueMatchTime(p.createdAt, "short")}
                    />
                    {parseWeeklyNewsId(p.id) ? " · AI-written newsletter" : p.author ? ` · ${p.author.name}` : ""}
                    {` · ${newsDiscordLabel(p.discord)}`}
                  </span>
                </span>
                <ActionForm action={toggleNewsPin} className="inline">
                  <input type="hidden" name="postId" value={p.id} />
                  <input
                    type="hidden"
                    name="pinned"
                    value={p.pinned ? "false" : "true"}
                  />
                  <SubmitButton variant="secondary" size="sm">
                    {p.pinned ? "Unpin" : "Pin"}
                  </SubmitButton>
                </ActionForm>
                <ActionForm action={deleteNewsPost} className="inline">
                  <input type="hidden" name="postId" value={p.id} />
                  <input type="hidden" name="version" value={newsVersion(p)} />
                  <SubmitButton
                    variant="secondary"
                    size="sm"
                    confirm={`Delete "${p.title}"? This can't be undone.${
                      p.discord.state === "posted"
                        ? " Its Discord copy is removed too."
                        : ""
                    }`}
                  >
                    Delete
                  </SubmitButton>
                </ActionForm>
                {/* Keyed on the text so a saved edit remounts the form with
                    the new text as its defaults (and folds it shut). */}
                <details
                  key={`${p.title}\u0000${p.body}`}
                  className="basis-full"
                >
                  <summary className="cursor-pointer text-xs text-muted hover:text-fg">
                    ✎ Edit
                  </summary>
                  <ActionForm
                    action={updateNewsPost}
                    className="mt-2 space-y-3"
                    hidden={{ postId: p.id, version: newsVersion(p) }}
                  >
                    <NewsEditor
                      connected={connected}
                      newsUrl={newsUrl}
                      original={{ id: p.id, title: p.title, body: p.body }}
                      copy={
                        p.discord.state === "posting" && p.discord.interrupted
                          ? "interrupted"
                          : p.discord.state
                      }
                    />
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </AdminSection>
  );
}

/** One line on each admin news row: where the post's Discord copy stands. */
function newsDiscordLabel(copy: NewsDiscordCopy): string {
  if (copy.state === "posted") return "on Discord";
  if (copy.state === "posting") {
    return copy.interrupted ? "Discord post interrupted" : "posting to Discord";
  }
  return "not on Discord";
}
