/** Poll a visible team room only. A quiet room still rechecks access every
 * minute. The caller returns true on a changed snapshot or active editing. */
export function watchRoom(refresh: () => Promise<boolean>) {
  let timer: number | undefined;
  let generation = 0;
  let quiet = 0;
  const visible = () => !document.hidden && navigator.onLine !== false;

  function schedule() {
    if (visible()) timer = window.setTimeout(tick, quiet >= 2 ? 60_000 : 25_000);
  }
  async function tick() {
    if (!visible()) return;
    const current = generation;
    const active = await refresh();
    // A hidden tab, a reconnect or an unmount cancels this read's timer.
    if (current !== generation) return;
    quiet = active ? 0 : quiet + 1;
    schedule();
  }
  function pause() {
    generation++;
    window.clearTimeout(timer);
  }
  function resume() {
    pause();
    quiet = 0;
    if (visible()) void tick();
  }
  function restore(e: PageTransitionEvent) {
    if (e.persisted) resume();
  }
  schedule();
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", restore);
  window.addEventListener("online", resume);
  window.addEventListener("offline", pause);
  return () => {
    pause();
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("pageshow", restore);
    window.removeEventListener("online", resume);
    window.removeEventListener("offline", pause);
  };
}
