"use client";

import { Fragment, type ReactNode } from "react";
import { useFollows } from "@/components/follows";

// Sort only the bounded directory page: the channels you follow come first.
export function ChannelGrid({ channels }: {
  channels: { id: string; content: ReactNode }[];
}) {
  const { followed } = useFollows("channels");
  const ordered = [...channels].sort((a, b) => Number(followed.includes(b.id)) - Number(followed.includes(a.id)));
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {ordered.map(c => <Fragment key={c.id}>{c.content}</Fragment>)}
  </div>;
}
