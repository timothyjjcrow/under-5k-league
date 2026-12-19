"use client";

import { Fragment, type ReactNode } from "react";
import { useFavoriteChannels } from "@/components/favorite-channel";

// Sort only the bounded directory page. Pins never leave the viewer's device.
export function ChannelGrid({ channels }: {
  channels: { id: string; content: ReactNode }[];
}) {
  const favorites = useFavoriteChannels();
  const ordered = [...channels].sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {ordered.map(c => <Fragment key={c.id}>{c.content}</Fragment>)}
  </div>;
}
