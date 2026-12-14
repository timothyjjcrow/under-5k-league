/** Browser timers accept at most a signed 32-bit millisecond delay. A long
 * season may include later rounds more than 24.8 days away. Re-check the
 * clock after each chunk, rather than closing those matches early. */
export function atPickDeadline(targetMs: number, callback: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const arm = () => {
    timer = setTimeout(() => {
      if (Date.now() >= targetMs) callback();
      else arm();
    }, Math.max(0, Math.min(targetMs - Date.now(), 2_147_483_647)));
  };
  arm();
  return () => clearTimeout(timer);
}
