"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Sends an old section link to the page that now holds it. A fragment
 * (`/players/<id>#player-matches`) never reaches the server, so a page that
 * was split into tabs reads it once on arrival. `targets` maps the old
 * section id to its full new address.
 */
export function MovedSections({ targets }: { targets: Readonly<Record<string, string>> }) {
  const router = useRouter();
  useEffect(() => {
    const section = window.location.hash.slice(1);
    if (Object.hasOwn(targets, section)) router.replace(targets[section]);
  }, [router, targets]);
  return null;
}
