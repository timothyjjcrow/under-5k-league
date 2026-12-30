import type { ReactNode } from "react";
import { Carving } from "../carving/carving";
import carving from "../carving/carving.module.css";
import type { CarvingName } from "../carving/carvings";
import { cn } from "@/lib/utils";
import { Landscape } from "./landscape";
import styles from "./landscape-header.module.css";

/** The top of an inside page: its carved landscape, set into the page behind
 * the title and the first cards. The usual one is short, so the page's own
 * content starts on the first screen; `tall` shows more of the picture.
 * The inhouse history keeps the inhouse room's own lake, as a thin strip. */
export function LandscapeHeader({
  title,
  subtitle,
  action,
  eyebrow,
  scene,
  tall = false,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  eyebrow?: ReactNode;
  scene: CarvingName | "inhouse";
  tall?: boolean;
}) {
  const lake = scene === "inhouse";
  return (
    <header
      className={cn("landscape-band", styles.header, lake ? styles.lake : styles.carved)}
      data-tall={tall || undefined}
    >
      {lake ? <Landscape /> : <Carving place={scene} />}
      <div className={cn(styles.words, !lake && carving.shade)}>
        {eyebrow}
        <h1 className="font-display font-bold tracking-tight">{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action && <div className={styles.actions}>{action}</div>}
    </header>
  );
}
