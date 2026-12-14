"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** Native selects can accept a change before their React handlers attach.
 * Keep the server selection visible until a choice can actually be applied. */
export function useInteractive() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
