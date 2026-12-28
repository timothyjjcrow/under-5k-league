import type { ReactNode } from "react";
import { PageTabs } from "@/components/page-tabs";

const tabs = [
  { key: "account", href: "/me", label: "Signup & account" },
  { key: "hours", href: "/me/availability", label: "Availability" },
  { key: "following", href: "/me/following", label: "Following" },
  { key: "alerts", href: "/me/notifications", label: "Alerts" },
  { key: "coach", href: "/me/coach", label: "My coach" },
] as const;

export type AccountTab = (typeof tabs)[number]["key"];

/** The one row of links across a signed-in player's own pages. */
export function AccountTabs({ active }: { active: AccountTab }) {
  return <PageTabs label="Account pages" tabs={tabs} active={active} fit className="mb-5" />;
}

/** The top of an account page: the tabs keep one place, the title sits under them. */
export function AccountHeader({ active, title, subtitle, children }: {
  active: AccountTab; title: string; subtitle?: ReactNode; children?: ReactNode;
}) {
  return (
    <header className="min-w-0">
      <AccountTabs active={active} />
      <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold [overflow-wrap:anywhere]">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        {children}
      </div>
    </header>
  );
}
