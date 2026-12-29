import type { ReactNode } from "react";
import { Landscape } from "./landscape";
import type { LandscapeName } from "./scene";
import styles from "./landscape-header.module.css";

/** The top of an inside page: a thin strip of the painting behind its title,
 * so the page's own content starts on the first screen. `tall` keeps the big
 * picture, for the pages about champions, and `guide` is How it works' own. */
export function LandscapeHeader({
  title,
  subtitle,
  action,
  eyebrow,
  guide = false,
  scene,
  detail = false,
  compact = false,
  tall = false,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  eyebrow?: ReactNode;
  guide?: boolean;
  scene: LandscapeName;
  detail?: boolean;
  compact?: boolean;
  tall?: boolean;
}) {
  return (
    <header
      className={`landscape-band ${styles.header}`}
      data-guide={guide || undefined}
      data-compact={compact || detail || undefined}
      data-detail={detail || undefined}
      data-slim={!tall && !guide ? true : undefined}
    >
      <Landscape place={scene} />
      <div className={styles.copy}>
        {eyebrow}
        <h1 className="font-display font-bold tracking-tight">{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        {action && <div className={styles.actions}>{action}</div>}
      </div>
    </header>
  );
}
