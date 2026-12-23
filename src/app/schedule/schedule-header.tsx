import { Landscape } from "@/components/landscape/landscape";
import type { ReactNode } from "react";
import styles from "./schedule-header.module.css";

export function ScheduleHeader({
  title,
  season,
  progress,
  matchNight,
  calendar,
}: {
  title: string;
  season?: string;
  progress?: string | null;
  matchNight?: string | null;
  calendar?: ReactNode;
}) {
  return (
    <header className={`landscape-band ${styles.header}`}>
      <Landscape place="crossing" />
      <div className={styles.copy}>
        {season && <div className={styles.season}>{season}</div>}
        <h1 className="font-display font-bold tracking-tight">{title}</h1>
        {progress && <p className={styles.progress}>{progress}</p>}
      </div>
      {calendar && (
        <div className={styles.footer}>
          {matchNight && <p>Usual slot · {matchNight}</p>}
          {calendar}
        </div>
      )}
    </header>
  );
}
