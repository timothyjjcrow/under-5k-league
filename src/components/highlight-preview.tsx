import Link from "@/components/app-link";
import { HighlightList } from "@/components/highlight-list";
import { Card, CardBody, CardHeader, LinkArrow, textLink } from "@/components/ui";
import type { HighlightItem } from "@/lib/highlights";

export function HighlightPreview({
  id, title, clips, href, action, headingLevel = 2,
}: {
  id: string;
  title: string;
  clips: HighlightItem[];
  href: string;
  action: string;
  headingLevel?: 2 | 3;
}) {
  if (!clips.length) return null;
  return (
    <Card id={id} className="min-w-0 scroll-mt-32">
      <CardHeader
        title={title}
        headingLevel={headingLevel}
        action={
          <Link href={href} className={textLink("inline-flex min-h-11 items-center gap-1 text-sm")}>
            {action} <LinkArrow />
          </Link>
        }
      />
      <CardBody>
        <HighlightList clips={clips} compact rankOffset={0} />
      </CardBody>
    </Card>
  );
}
