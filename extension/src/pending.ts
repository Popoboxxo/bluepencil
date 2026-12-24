/**
 * Unassigned sites — which origins wait for an assignment and what the toolbar icon says (FR-6.38).
 *
 * Pure: no `chrome.*`. The worker stores the list in `chrome.storage.session`, so no record of
 * visited pages outlives the browser; the options page reads it.
 */
import { normaliseOrigin } from "../../src/core/origin";
import { resolveOrigin, type ExtensionConfig } from "./profiles";

export const PENDING_KEY = "bluepencil:pending-origins";

const MAX_PENDING = 20;

/** Newest first, each origin once, at most 20. */
export function addPending(list: readonly string[], origin: string): string[] {
  return [origin, ...list.filter((entry) => entry !== origin)].slice(0, MAX_PENDING);
}

/**
 * The badge for a page address, or `null` when there is nothing to decide: a matched profile, a
 * switched-off site, a page without a web origin, or a site a profile claims although its hub
 * connection is missing (it is assigned, and local by the binding rule).
 */
export function badgeFor(
  config: ExtensionConfig,
  origin: string | null,
): { text: string; title: string } | null {
  const site = normaliseOrigin(origin);
  if (site === null) return null;
  const resolution = resolveOrigin(config, site);
  if (resolution.kind === "local") {
    if (resolution.reason === "disabled") return null;
    if (resolution.reason === "conflict") return badge("!", "two profiles claim this site");
    const claimed = config.profiles.some((profile) =>
      profile.origins.some((entry) => entry.origin === site && entry.state === "on"),
    );
    if (claimed) return null;
  } else if (resolution.via !== "catch-all") {
    return null;
  }
  const waiting = config.profiles.some((profile) =>
    profile.origins.some((entry) => entry.origin === site && entry.state === "pending"),
  );
  if (waiting) return badge("?", "waiting for confirmation");
  if (resolution.kind === "local") return badge("?", "not assigned, local");
  return badge("?", `not assigned, using ${resolution.profile.appName || "the catch-all profile"}`);
}

function badge(text: string, sentence: string): { text: string; title: string } {
  return { text, title: `Bluepencil — ${sentence}` };
}
