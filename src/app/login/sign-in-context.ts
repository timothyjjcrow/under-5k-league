import { readingPath } from "@/lib/navigation-context";

type SignInContext = { purpose: string; guest?: { href: string; label: string } };

// Share a way back to a known public page without rendering a raw return
// path as text. The Steam link itself keeps the full validated destination.
export function signInContext(path: string): SignInContext {
  const href = path.split(/[?#]/)[0];
  function guest(label: string, purpose: string) {
    const destination = readingPath(new URL(path, "https://league.invalid"));
    return { guest: { href: destination, label }, purpose };
  }
  if (/^\/matches\/[\w-]+$/.test(href)) return guest("View the match", "Sign in to return to this match. Players can check in here before kickoff.");
  if (/^\/scrims\/[\w-]+$/.test(href)) return guest("View the scrim", "Sign in to return to this practice match.");
  if (/^\/teams\/[\w-]+$/.test(href)) return guest("View the team", "Sign in to return to this team’s roster and fixtures.");
  if (/^\/players\/[\w-]+$/.test(href) && href !== "/players/compare") return guest("View the player", "Sign in to return to this player’s profile.");
  switch (href) {
    case "/teams": return guest("View teams", "Sign in to return to the team directory.");
    case "/players": return guest("View players", "Sign in to return to the player directory.");
    case "/players/compare": return guest("Compare players", "Sign in to return to the player comparison.");
    case "/inhouse": {
      const invite = new URLSearchParams(path.split("#")[0].split("?")[1]).getAll("imin");
      return guest("View the lobby", invite.length === 1 && invite[0] === "1"
        ? "Sign in to accept the inhouse night invite. You may need to link Discord first."
        : "Sign in to join the inhouse queue. You’ll return to the lobby.");
    }
    case "/standins": return guest("View the standin board", "Sign in to return to the standin board and offer to play.");
    case "/fantasy": return guest("View fantasy", "Sign in to manage your fantasy five.");
    case "/pickem": return guest("View pick’em", "Sign in to make your picks before kickoff.");
    case "/schedule": return guest("View the schedule", "Sign in to return to the schedule and check in for your matches.");
    case "/draft": return guest("View the draft", "Sign in to return to the draft room.");
    case "/scrims": return guest("View scrims", "Sign in to return to practice matches.");
    case "/my-team":
    case "/captains": return { purpose: "Sign in to open your team: check-ins, lineup, roster and scrims." };
    case "/me": return { purpose: "Sign in to open your account and continue setting up for the league." };
    default: return { purpose: "Sign in to continue where you left off." };
  }
}
