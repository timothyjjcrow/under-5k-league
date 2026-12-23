import type { ReactNode } from "react";
import { Landscape } from "./landscape";
import type { LandscapeName } from "./scene";
import styles from "./landscape-header.module.css";

/** Compact headers leave room for filters. Detail pages can fit a short
 * return link beside the title and use a tighter crop over the results. */
export function LandscapeHeader({
  title,
  subtitle,
  action,
  eyebrow,
  guide = false,
  scene,
  detail = false,
  compact = false,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  eyebrow?: ReactNode;
  guide?: boolean;
  scene: LandscapeName;
  detail?: boolean;
  compact?: boolean;
}) {
  return (
    <header
      className={`landscape-band ${styles.header}`}
      data-guide={guide || undefined}
      data-compact={compact || detail || undefined}
      data-detail={detail || undefined}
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
