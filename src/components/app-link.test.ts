import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NextLink from "next/link";
import Link from "./app-link";
import { sourceFiles } from "../../test/support/source-files";

// Prefetching is production-only, so no browser suite (they run `next dev`)
// can see it. These checks are what keep a visible link from costing a server
// render on every page view again.

describe("Link", () => {
  it("renders next/link with prefetching off unless the call site asks", () => {
    const plain = Link({ href: "/players", children: "Players" });
    expect(plain.type).toBe(NextLink);
    expect(plain.props).toMatchObject({ href: "/players", prefetch: false });
    expect(Link({ href: "/x", children: "x", prefetch: null }).props.prefetch).toBeNull();
    expect(Link({ href: "/x", children: "x", prefetch: true }).props.prefetch).toBe(true);
  });

  it.each(["/simulator", "/rooting"])("keeps %s discoverable and skips the scenario tree", (page) => {
    const entry = renderToStaticMarkup(createElement(Link, { href: page }, "Open"));
    expect(entry).not.toContain("nofollow");
    const path = `${page}?season=s&team=t&p=abc.012#scores`;
    const pick = renderToStaticMarkup(createElement(Link, { href: path }, "Pick"));
    expect(pick).toContain('rel="nofollow"');
    expect(pick).toContain(`href="${page}?season=s&amp;team=t&amp;p=abc.012#scores"`);
  });

  it("preserves link options and existing rel tokens on scenario links", () => {
    const ref = createRef<HTMLAnchorElement>();
    const link = Link({
      href: "/simulator?b=abc", prefetch: null, rel: "noopener noreferrer", ref,
    });
    expect(link.props).toMatchObject({ rel: "noopener noreferrer nofollow", prefetch: null });
    expect(link.props.ref).toBe(ref);
    expect(Link({ href: "/rooting?team=t", rel: "ugc nofollow" }).props.rel).toBe("ugc nofollow");
    const objectLink = Link({ href: { pathname: "/rooting", query: { team: "t" } } });
    expect(objectLink.props).toMatchObject({ prefetch: false, rel: "nofollow" });
  });

  it("leaves other query strings and anchors alone", () => {
    for (const href of ["/watch?channel=live", "/rooting#guide", "/simulator-extra?p=a", "/login?next=/rooting?team=t"]) {
      expect(Link({ href, rel: "noopener" }).props.rel).toBe("noopener");
    }
  });

  it("is the only module that imports next/link", () => {
    const files = sourceFiles("src/**/*.{ts,tsx}", 500);
    const direct = files.filter(
      (f) =>
        f.path !== "src/components/app-link.tsx" &&
        /from\s+["']next\/link["']|import\(\s*["']next\/link["']\s*\)/.test(f.text),
    );
    expect(direct.map((f) => f.path)).toEqual([]);
    // The guard means something only while the site's links go through it.
    const users = files.filter((f) => f.text.includes('from "@/components/app-link"'));
    expect(users.length).toBeGreaterThanOrEqual(90);
  });
});
