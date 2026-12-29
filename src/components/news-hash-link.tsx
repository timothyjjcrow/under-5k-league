"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** An old shared /news#id link opens that post, on the list or not. */
export function NewsHashLink() {
  const router = useRouter();
  useEffect(() => {
    const resolve = () => {
      let id: string;
      try {
        id = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        return;
      }
      // Any other element's id (the skip link's #main) is an ordinary jump.
      const target = id ? document.getElementById(id) : null;
      if (!id || (target && !target.hasAttribute("data-news-post"))) return;
      const url = new URL(window.location.href);
      if (url.searchParams.get("post") === id) return;
      router.replace(
        `/news?${new URLSearchParams({ post: id })}#${encodeURIComponent(id)}`,
      );
    };
    resolve();
    window.addEventListener("hashchange", resolve);
    return () => window.removeEventListener("hashchange", resolve);
  }, [router]);
  return null;
}
