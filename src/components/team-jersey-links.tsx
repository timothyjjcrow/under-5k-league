import { LinkArrow, textLink } from "@/components/ui";
import type { TeamJersey } from "@/lib/team-jerseys";
import { cn } from "@/lib/utils";

/**
 * A team's jerseys as a lineup: the front they all share, then each player's
 * back (name, number and role on the shirt), each a link to that player's own
 * product, then the whole shop that sells the set. The pictures are the
 * jerseys on their own, no model, served from public/ and loaded lazily
 * (plain <img>, not next/image: the files are already web-sized, and resizing
 * them would cost the box's one CPU per cold copy). Every link leaves the site
 * in a new tab.
 */
export function TeamJerseyLinks({
  jersey,
  teamName,
}: {
  jersey: TeamJersey;
  /** The team as the site names it, which can differ from its shop. */
  teamName: string;
}) {
  return (
    <article className="min-w-0 overflow-hidden rounded-[var(--radius)] border border-line bg-surface shadow-sm shadow-black/10">
      {/* Two tiles a row on a phone, three on a tablet, one row on a desktop:
          six for a full team, five for one with a position short. */}
      <ul
        className={cn(
          "grid grid-cols-2 gap-1.5 p-2 sm:grid-cols-3",
          jersey.products.length < 5 ? "lg:grid-cols-5" : "lg:grid-cols-6",
        )}
      >
        <li className="min-w-0">
          <figure className="flex h-full flex-col rounded-md px-1.5 pb-2 pt-1.5">
            <JerseyPicture
              src={jersey.frontImage}
              alt={`Front of the ${teamName} jersey`}
            />
            <figcaption className="mt-1.5 flex min-h-6 items-center px-1 text-sm font-semibold text-muted">
              Front
            </figcaption>
          </figure>
        </li>
        {jersey.products.map((product) => (
          <li key={product.position} className="min-w-0">
            <a
              href={product.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${product.player}'s jersey, number ${product.position}, in the Fourthwall shop (opens in a new tab)`}
              className="group flex h-full flex-col rounded-md px-1.5 pb-2 pt-1.5 text-sm text-fg transition-colors hover:bg-surface-2 hover:text-info focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
            >
              <JerseyPicture src={product.backImage} alt="" />
              <span className="mt-1.5 flex min-w-0 items-center gap-2 px-1">
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded bg-surface-2 text-[11px] font-semibold tabular-nums text-muted"
                  aria-hidden="true"
                >
                  {product.position}
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {product.player}
                </span>
                <span className="shrink-0 text-muted" aria-hidden="true">
                  ↗
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="border-t border-line-soft px-4 py-3 text-sm">
        <a
          href={jersey.shopUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`All ${jersey.shopLabel} on Fourthwall (opens in a new tab)`}
          className={textLink()}
        >
          All {jersey.shopLabel} <LinkArrow out />
        </a>
      </p>
    </article>
  );
}

/** One square jersey picture: 600 × 600 files, so no layout shift. */
function JerseyPicture({ src, alt }: { src: string; alt: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      width={600}
      height={600}
      loading="lazy"
      decoding="async"
      className="aspect-square h-auto w-full object-contain transition-transform duration-200 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
    />
  );
}
