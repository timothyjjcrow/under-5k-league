"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { atPickDeadline } from "@/components/pickem-timer";

/**
 * Refresh the server-rendered Pick'em partition when the next open fixture
 * locks. The button leaf handles the exact millisecond locally; this refresh
 * moves the whole card into locked review and reveals the now-public split.
 */
export function PickemDeadlineRefresh({ targetMs }: { targetMs: number }) {
  const router = useRouter();

  useEffect(() => {
    return atPickDeadline(targetMs, () => router.refresh());
  }, [router, targetMs]);

  return null;
}
