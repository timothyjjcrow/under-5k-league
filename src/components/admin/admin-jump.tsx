"use client";

import { useRouter } from "next/navigation";
import { adminHref } from "@/lib/admin-tabs";
import { revealSection } from "@/components/section-nav";

// Use the same phase-aware names and destinations as the admin to-do list.
// This keeps the menu stable while individual tools stream into the page.
export function AdminJump({
  groups,
}: {
  groups: {
    label: string;
    current: boolean;
    options: { id: string; title: string }[];
  }[];
}) {
  const router = useRouter();
  function jump(id: string) {
    const group = groups.find((g) => g.options.some((item) => item.id === id));
    if (!group) return;
    if (!group.current) {
      router.push(adminHref(id));
      return;
    }
    window.location.hash = id;
    revealSection(id, true, "marked");
  }
  // Always back on "Jump to tool…", so the same tool can be picked twice.
  return (
    <select
      value=""
      aria-label="Jump to admin tool"
      className="min-h-11 min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base font-medium max-lg:flex-1 lg:ml-auto lg:min-h-10 lg:w-44 lg:text-sm"
      onChange={(event) => jump(event.target.value)}
    >
      <option value="">Jump to tool…</option>
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.options.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
