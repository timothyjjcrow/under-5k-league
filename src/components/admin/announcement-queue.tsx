import { discardWaitingDiscordPosts } from "@/app/actions/admin-discord";
import { prisma } from "@/lib/prisma";
import { postsByKind } from "@/lib/league-health";
import { normalizeMentionAllowlist } from "@/lib/discord-payload";
import { deliveryErrorLabel, refusedPostPreview } from "@/lib/league-delivery";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutomationTimestamp } from "./automation-runner";

const select = {
  id: true,
  content: true,
  mentions: true,
  dedupeKey: true,
  status: true,
  lastErrorCode: true,
  attempts: true,
  createdAt: true,
  sentAt: true,
} as const;

function audience(json: string) {
  try {
    const list = normalizeMentionAllowlist(JSON.parse(json));
    const people = list?.users?.length ?? 0;
    const roles = list?.roles?.length ?? 0;
    return (
      [
        people && `${people} player${people === 1 ? "" : "s"}`,
        roles && `${roles} role${roles === 1 ? "" : "s"}`,
      ]
        .filter(Boolean)
        .join(" · ") || "No mentions"
    );
  } catch {
    return "Check mentions";
  }
}

// Render a short server-side excerpt. Never serialize a raw queue record,
// webhook, allowlist or deduplication key into a client component.
export async function AnnouncementQueue() {
  const result = await Promise.all([
    prisma.leagueAnnouncement.findMany({
      where: { status: { in: ["PENDING", "SENDING"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 10,
      select,
    }),
    prisma.leagueAnnouncement.findMany({
      where: { status: "SENT" },
      orderBy: { sentAt: "desc" },
      take: 5,
      select,
    }),
  ]).catch(() => null);
  if (!result)
    return (
      <p className="text-sm text-muted">
        Queue unavailable. Refresh to try again.
      </p>
    );
  const [waiting, sent] = result;
  if (!waiting.length && !sent.length) return null;

  return (
    <details
      open={waiting.length > 0}
      className="rounded-xl border border-line bg-surface-2/40 px-3"
    >
      <summary className="cursor-pointer py-3 text-sm font-semibold text-fg">
        Announcement queue ·{" "}
        {waiting.length ? "Review waiting posts" : "Recent deliveries"}
      </summary>
      <p className="text-xs text-muted">
        First 10 waiting and last 5 delivered league posts. News and webhook
        tests go directly to Discord. Queued mentions may change before
        delivery.
      </p>
      <ul className="mt-2 divide-y divide-line">
        {[...waiting, ...sent].map((row) => {
          const excerpt = refusedPostPreview(
            row.content
              .replace(/https?:\/\/[^\s>]+/gi, "[link]")
              .replace(/<@&\d+>/g, "@role")
              .replace(/<@!?\d+>/g, "@player")
              .replace(/<t:\d+(:\w)?>/g, "[time]")
              .replace(/\d{17,20}/g, "…")
              .replace(/[*_`]/g, ""),
          );
          const pending = row.status === "PENDING";
          const reason = pending ? deliveryErrorLabel(row.lastErrorCode) : null;
          return (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-2 py-3 sm:flex-nowrap"
            >
              <div className="min-w-0 flex-auto space-y-1 text-xs text-muted [overflow-wrap:anywhere]">
                <p>
                  <strong className={pending ? "text-accent" : "text-fg"}>
                    {pending
                      ? "Waiting"
                      : row.status === "SENT"
                        ? "Delivered"
                        : "Sending"}
                  </strong>
                  {" · "}
                  <AutomationTimestamp
                    value={row.sentAt ?? row.createdAt}
                    emptyLabel="unknown time"
                  />
                  {" · "}
                  {audience(row.mentions)}
                </p>
                <p className="text-sm text-fg">
                  {excerpt || postsByKind([row.dedupeKey])[0]?.label}
                </p>
                {reason && (
                  <p>
                    {row.attempts} {row.attempts === 1 ? "attempt" : "attempts"}{" "}
                    · {reason}
                  </p>
                )}
              </div>
              {pending && (
                <ActionForm
                  action={discardWaitingDiscordPosts}
                  hidden={{
                    upTo: String(row.createdAt.getTime()),
                    postId: row.id,
                  }}
                >
                  <SubmitButton
                    variant="secondary"
                    size="sm"
                    confirm={`Cancel only this waiting post? “${excerpt ?? "Announcement"}”\nOther posts will stay in the queue.`}
                  >
                    Cancel post
                  </SubmitButton>
                </ActionForm>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
