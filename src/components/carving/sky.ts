// The light over Home's carving. Kept for the tab, apart from the motion
// preference, which belongs to the device.
export type Sky = "cycle" | "sunset" | "moonlight";
const skyKey = "ggd2l:sky";

let chosen: Sky | undefined;
export function currentSky(): Sky {
  if (chosen) return chosen;
  try {
    const choice = sessionStorage.getItem(skyKey);
    if (choice === "sunset" || choice === "moonlight") return choice;
  } catch {
    // No storage in this tab.
  }
  return "cycle";
}
export const defaultSky = (): Sky => "cycle";
export function watchSky(refresh: () => void) {
  window.addEventListener(skyKey, refresh);
  return () => window.removeEventListener(skyKey, refresh);
}
export function chooseSky(choice: Sky) {
  chosen = choice;
  try {
    if (choice === "cycle") sessionStorage.removeItem(skyKey);
    else sessionStorage.setItem(skyKey, choice);
  } catch {
    // Keep the setting for client-side navigation.
  }
  window.dispatchEvent(new Event(skyKey));
}

/** The automatic day and night: about eight and a half minutes around. */
export function moonlit(time: number) {
  const hour = time % 512;
  return hour >= 155 && hour < 432;
}
