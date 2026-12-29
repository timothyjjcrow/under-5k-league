import { AutoOpenDetails } from "@/components/auto-open-details";
import { LinkifiedText } from "@/components/ui";
import { cn } from "@/lib/utils";

// The editor stores plain text. Recognize only a subhead at the beginning
// of a paragraph, plus the original labels in older weekly posts.
function newsletterSections(body: string) {
  const sections: { heading?: string; paragraphs: string[] }[] = [];
  for (const block of body.trim().replace(/\r\n?/g, "\n").split(/\n(?:[ \t]*\n)+/)) {
    const label = /^(?:##[ \t]+([^\n]+)|(Results|Inside the games|Standings|Around Discord|Up next))(?:\n|$)/.exec(block);
    const heading = (label?.[1] ?? label?.[2])?.trim();
    if (heading || !sections.length) sections.push({ heading, paragraphs: [] });
    const paragraph = heading && label ? block.slice(label[0].length) : block;
    if (paragraph) sections[sections.length - 1].paragraphs.push(paragraph);
  }
  return sections;
}

/**
 * One weekly issue: its opening story, its headed sections and its links. The
 * week's page and a post's own page (/news?post=) both print it. With `foldFor`
 * a phone gets the opening and the rest one tap away, so the week's results
 * stay close; a wide screen, and a link to the issue itself, open it.
 */
export function WeeklyNewsletter({ body, mediaLabel, foldFor }: {
  body: string;
  mediaLabel: string;
  /** Fold the rest on a phone until a link names this element's id. */
  foldFor?: string;
}) {
  const sections = newsletterSections(body);
  const wrap = "space-y-7 text-base leading-7 text-fg/95 [overflow-wrap:anywhere]";
  if (foldFor && sections.length > 1) return (
    <div className={cn("mt-5", wrap)}>
      <NewsletterSections sections={sections.slice(0, 1)} first={0} mediaLabel={mediaLabel} />
      <AutoOpenDetails id={`${foldFor}-rest`} openFor={foldFor} openFromWidth="64rem">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-info [details[open]>&]:hidden">Read the full story</summary>
        <div className={wrap}>
          <NewsletterSections sections={sections.slice(1)} first={1} mediaLabel={mediaLabel} />
        </div>
      </AutoOpenDetails>
    </div>
  );
  return (
    <div className={cn("mt-5", wrap)}>
      <NewsletterSections sections={sections} first={0} mediaLabel={mediaLabel} />
    </div>
  );
}

function NewsletterSections({ sections, first, mediaLabel }: {
  sections: ReturnType<typeof newsletterSections>;
  /** The first one's place in its issue; the issue's opening line is larger. */
  first: number;
  mediaLabel: string;
}) {
  return (
    <>
      {sections.map(({ heading, paragraphs }, offset) => {
        const index = first + offset;
        const Group = heading ? "section" : "div";
        return (
          <Group key={index} className="space-y-4">
            {heading && (
              <h3 className="font-display text-xl leading-snug font-semibold text-balance text-fg sm:text-2xl">
                {heading}
              </h3>
            )}
            {paragraphs.map((text, i) => (
              <p
                key={i}
                className={cn(
                  "whitespace-pre-wrap",
                  index === 0 && i === 0 && "text-lg leading-relaxed text-fg sm:text-xl",
                )}
              >
                <LinkifiedText text={text} mediaLabel={mediaLabel} />
              </p>
            ))}
          </Group>
        );
      })}
    </>
  );
}
