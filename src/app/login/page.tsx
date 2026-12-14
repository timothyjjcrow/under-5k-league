import { Landscape } from "@/components/landscape/landscape";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import Link from "@/components/app-link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import type { LandscapeName } from "@/components/landscape/scene";
import { safeReturnPath } from "@/lib/return-path";
import { getActiveSeason } from "@/lib/season";
import { SEASON_STATUS } from "@/lib/constants";
import { standinSignupOpen } from "@/lib/how-it-works";
import { singleSearchParam } from "@/lib/search-params";
import { Card, CardBody, buttonClasses, textLink } from "@/components/ui";
import { SteamSignInNote } from "@/components/steam-sign-in";
import { signInContext } from "./sign-in-context";

export const metadata = { title: "Sign in" };

// The Steam callback bounces failures back here as ?error=<code>. Map only
// KNOWN codes to copy — never echo the raw query value (injection/phishing
// hygiene); anything unknown gets the generic line.
const LOGIN_ERRORS: Record<string, string> = {
  steam: "Steam didn't confirm your sign-in — give it another try.",
  rate: "Too many sign-in attempts — wait a minute, then try again.",
};
const GENERIC_LOGIN_ERROR = "Sign-in didn't go through — please try again.";

// Only public guest links participate. Keep filters and fragments intact
// for the return journey without using them to select the painting.
function signInScenery(guest?: string): LandscapeName {
  const path = guest?.split(/[?#]/)[0];
  if (!path) return "match";
  if (path === "/inhouse") return "inhouse";
  if (path === "/teams") return "harbor";
  if (path.startsWith("/teams/")) return "arena";
  if (path === "/scrims" || path.startsWith("/scrims/")) return "mill";
  if (path === "/players/compare" || path === "/players") return "ridge";
  if (path === "/standins") return "relay";
  if (path === "/fantasy") return "isles";
  if (path.startsWith("/players/")) return "grove";
  if (path === "/draft") return "draft";
  if (path === "/schedule") return "crossing";
  if (path === "/pickem") return "orchard";
  return "match";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string | string[];
    next?: string | string[];
    signedOut?: string | string[];
  }>;
}) {
  const {
    error: rawError,
    next: rawNext,
    signedOut: rawSignedOut,
  } = await searchParams;
  // A repeated key arrives as an array; singleSearchParam reads it as absent.
  // `?next=/a&next=/b` used to crash the page on `.trim()`.
  const error = singleSearchParam(rawError);
  const signedOut = singleSearchParam(rawSignedOut);
  // Validated same-origin path to land on after sign-in (never echoed as
  // text; only ever used inside our own hrefs/redirects).
  const next = safeReturnPath(singleSearchParam(rawNext));

  const user = await getSessionUser();
  if (user) redirect(next ?? "/"); // already signed in → straight back

  // hasOwnProperty guard (the /me ?discord= pattern): a crafted
  // ?error=__proto__/constructor/toString resolves an inherited truthy
  // non-string past the ?? fallback and crashes the render as a JSX child.
  const errorCopy = error
    ? Object.prototype.hasOwnProperty.call(LOGIN_ERRORS, error)
      ? LOGIN_ERRORS[error]
      : GENERIC_LOGIN_ERROR
    : null;

  const steamHref = next
    ? `/api/auth/steam?next=${encodeURIComponent(next)}`
    : "/api/auth/steam";
  const devSuffix = next ? `&redirect=${encodeURIComponent(next)}` : "";

  const devLogin = process.env.ALLOW_DEV_LOGIN === "true";
  // Both player and standin signups lead to /me. Keep the same wording
  // through the handoff to Steam, without assuming a visitor has a signup.
  const joining = next === "/me" ? await signupIntro() : null;
  const context = next ? signInContext(next) : null;
  // Keep the place the player just left in sight through the Steam handoff.
  const scene = signInScenery(context?.guest?.href);
  const intro = joining ?? context?.purpose ?? "Use Steam to create or return to your league account.";

  return (
    <div className="mx-auto max-w-md sm:pt-8">
      <Card className="overflow-hidden shadow-xl shadow-black/20">
        <div className="relative isolate h-36 [--controls-left:0.75rem] [--controls-right:auto] [--controls-top:calc(100%_-_3.625rem)] [--veil:linear-gradient(transparent_64%,var(--color-surface)_99%)] sm:h-44">
          <Landscape place={scene} controls="inline" />
        </div>
        <CardBody className="space-y-5 pt-1 text-center">
          {/* No logo in the card: the header already shows it. */}
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-accent">
              {LEAGUE_CONFIG.gameServerRegion} servers
            </p>
            <h1 className="font-display text-3xl font-semibold text-fg">
              Sign in to {LEAGUE_CONFIG.name}
            </h1>
            <p className="mt-3 text-sm text-muted">
              {intro}
            </p>
          </div>

          {signedOut === "1" ? (
            <div
              role="status"
              className="rounded-lg border border-success/40 bg-success/10 px-3 py-2.5 text-sm text-success"
            >
              You&apos;re signed out. See you next match.
            </div>
          ) : null}

          {errorCopy ? (
            <div
              role="alert"
              className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm text-danger-soft"
            >
              {errorCopy}
            </div>
          ) : null}

          {/* The page does one job, so Steam is its one primary button. The
              note under it is the collection notice and stays visible. */}
          <div className="space-y-3">
            <a
              href={steamHref}
              rel="nofollow"
              className={buttonClasses("primary", "lg", "w-full gap-3")}
            >
              <SteamIcon />
              Sign in through Steam
            </a>
            <SteamSignInNote />
          </div>
          {context?.guest ? (
            <Link href={context.guest.href} className={textLink("inline-flex min-h-11 items-center text-sm")}>
              {context.guest.label} as a guest →
            </Link>
          ) : null}

          {devLogin ? (
            <div className="space-y-3 border-t border-line pt-5 text-left">
              <p className="text-center text-xs uppercase tracking-wide text-muted">
                Developer quick login
              </p>
              <div className="grid grid-cols-2 gap-2">
                <DevLoginLink
                  label="Admin"
                  href={`/api/auth/dev?name=Admin&steamId=76561190000000001&admin=1${devSuffix}`}
                  accent
                />
                <DevLoginLink
                  label="Player"
                  href={`/api/auth/dev?name=Test+Player&steamId=76561190000000002${devSuffix}`}
                />
              </div>
              <p className="text-center text-[11px] text-muted">
                Only shown because ALLOW_DEV_LOGIN=true. Disable in production.
              </p>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <nav aria-label="Browse without signing in" className="mt-5 flex flex-wrap justify-center gap-x-5 text-sm">
        <Link href="/" className={textLink("inline-flex min-h-11 items-center")}>← Back to home</Link>
        <Link href="/players" className={textLink("inline-flex min-h-11 items-center")}>Browse players</Link>
        <Link href="/how-it-works" className={textLink("inline-flex min-h-11 items-center")}>How it works</Link>
      </nav>
    </div>
  );
}

function DevLoginLink({
  label,
  href,
  accent,
}: {
  label: string;
  href: string;
  accent?: boolean;
}) {
  return (
    <a
      href={href}
      className={
        accent
          ? "flex min-h-11 items-center justify-center rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-center text-sm font-medium text-accent hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          : "flex min-h-11 items-center justify-center rounded-lg border border-line bg-surface-2 px-3 py-2 text-center text-sm font-medium hover:border-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      }
    >
      {label}
    </a>
  );
}

function SteamIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 0C5.6 0 .3 4.9 0 11.1l6.4 2.6c.5-.4 1.2-.6 1.9-.6h.2l2.9-4.2v-.1c0-2.5 2-4.5 4.5-4.5s4.6 2 4.6 4.6-2 4.6-4.6 4.6h-.1L11.6 16v.2c0 1.9-1.5 3.4-3.4 3.4-1.6 0-3-1.2-3.3-2.7L.3 15.1C1.8 20.3 6.4 24 12 24c6.6 0 12-5.4 12-12S18.6 0 12 0zM7.5 18.2l-1.5-.6c.3.6.8 1 1.5 1.3 1.4.6 3-.1 3.6-1.5.3-.7.3-1.4 0-2.1s-.8-1.2-1.5-1.5c-.7-.3-1.4-.3-2 0l1.5.6c1 .4 1.5 1.6 1 2.6s-1.6 1.3-2.6.8zm10.8-6.6c1.7 0 3-1.4 3-3s-1.3-3.1-3-3.1-3 1.4-3 3 1.3 3.1 3 3.1zm0-5.2c1.2 0 2.2 1 2.2 2.2s-1 2.2-2.2 2.2-2.3-1-2.3-2.2 1-2.2 2.3-2.2z" />
    </svg>
  );
}

async function signupIntro(): Promise<string | null> {
  const season = await getActiveSeason();
  if (!season) return null;
  if (season.status === SEASON_STATUS.SIGNUPS) {
    return `Sign in with Steam to join ${season.name}. Your signup form opens next.`;
  }
  if (standinSignupOpen({ phase: season.status, registrationStatus: null })) {
    return `Standin signups are open for ${season.name}. Sign in to register or manage your account.`;
  }
  return null;
}
