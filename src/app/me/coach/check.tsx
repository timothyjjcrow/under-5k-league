"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkCoachReplay } from "@/app/actions/coach";
import { Button } from "@/components/ui";

export function ReplayCheck({ gameId }: { gameId: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="secondary" data-coach-check disabled={busy}
        onClick={() => start(async () => {
          setMessage("");
          try {
            const result = await checkCoachReplay(gameId);
            setMessage(result.message);
            if (result.ok) router.refresh();
          } catch { setMessage("Connection interrupted. Try again later."); }
        })}>
        {busy ? "Checking…" : "Check OpenDota"}
      </Button>
      <span className="text-xs text-muted" role="status">{message}</span>
    </div>
  );
}
