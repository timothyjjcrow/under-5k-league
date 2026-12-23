import { createHash } from "node:crypto";

// Compare only the text the editor reviewed. Pinning is a separate operation.
export function newsVersion(post: { title: string; body: string }) {
  return createHash("sha256").update(JSON.stringify([post.title, post.body])).digest("hex");
}
