"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { buttonClasses } from "@/components/ui";

type Angle = { id: string; label: string; available: boolean; content: ReactNode };

function onHashChange(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

// The hash lets guests link straight to a broadcast, including a restart.
// Changing angles uses only the already loaded page and keeps Back working.
export function ReplayAngles({ angles }: { angles: Angle[] }) {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash, () => "");
  const selected = angles.find(angle => "#" + angle.id === hash) ?? angles.find(angle => angle.available) ?? angles[0];
  if (angles.length === 1) return <div id={selected.id} className="scroll-mt-48">{selected.content}</div>;
  return <>
    <div role="group" aria-label="Choose a perspective" className="flex flex-wrap gap-2">
      {angles.map(angle => <a key={angle.id} href={"#" + angle.id} id={angle.id}
        aria-current={angle === selected ? "true" : undefined}
        className={buttonClasses(angle === selected ? "primary" : "secondary", "sm",
          "h-auto min-h-11 max-w-full scroll-mt-48 whitespace-normal py-2 text-center [overflow-wrap:anywhere] sm:h-auto")}>
        {angle.label}{!angle.available && " · No replay"}
      </a>)}
    </div>
    {angles.map(angle => <div key={angle.id} hidden={angle !== selected}>{angle.content}</div>)}
  </>;
}
