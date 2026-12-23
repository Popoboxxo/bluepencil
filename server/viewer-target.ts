/**
 * Which page a viewer request is about (K14, FR-6.33).
 *
 * A proxied document runs on the **viewer's** origin, so everything the layer can read from
 * `location` names the viewer: every note would say `<viewer origin>` + `{base}/view`, and all
 * proxied pages would share one bucket. The viewer knows the real address — it fetched it — so it
 * puts it into the request headers of the layer it injects, and the note routes of the viewer
 * surface record it and list only that page's notes.
 *
 * **This is a statement, not a credential.** The target's own JavaScript runs in the same document
 * and can send any value, exactly as it could always post a note with any `origin`. The header
 * therefore decides where a note is *filed* and never what a request *may do*: authorization is
 * `authorize()` alone, and a caller without the header sees everything its session allows.
 */
import { normaliseOrigin } from "../src/core/origin";

/** The header the injected layer carries: `<origin><path>` of the proxied page. */
export const VIEWER_TARGET_HEADER = "x-bluepencil-target";

/** A page in the two fields a note keeps (FR-2.2): canonical origin and path. */
export interface ViewerTarget {
  origin: string;
  route: string;
}

/**
 * The header value for a fetched URL. The query is dropped like the layer drops it from
 * `location` (G8): it may carry a token, and it is not part of a stored route.
 */
export function viewerTargetValue(href: string): string {
  const url = new URL(href);
  return `${url.origin}${url.pathname}`;
}

/** Strict inverse of {@link viewerTargetValue}; `null` for anything it could not have produced. */
export function parseViewerTarget(value: string): ViewerTarget | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const origin = normaliseOrigin(url.origin);
  if (origin === null || `${origin}${url.pathname}` !== value) return null;
  return { origin, route: url.pathname };
}
