import { PageTabs } from "@/components/page-tabs";

/** How it works and Rules are one entry in the menus, with a tab each. */
export function GuideTabs({ active }: { active: "how" | "rules" }) {
  return (
    <PageTabs
      label="League guide"
      active={active}
      className="mt-4 mb-4"
      tabs={[
        { key: "how", href: "/how-it-works", label: "How it works" },
        { key: "rules", href: "/rules", label: "Rules" },
      ]}
    />
  );
}
