/**
 * Small HTTP helpers shared by the hub handler and the viewer surface.
 *
 * Leaf module: it imports types only (no runtime import of `handler.ts` or `viewer.ts`), so the
 * viewer can use `surfaceOf`/`isLoopbackAddress` without pulling in the request handler.
 */
import type { HandlerContext, HubSurface } from "./handler-types";

/**
 * The surface this context belongs to. Total and stateless: only the literal `"viewer"` selects the
 * viewer, so a missing (0.13.0) or unexpected value can never fall into a third, ungated state.
 */
export function surfaceOf(context: HandlerContext): HubSurface {
  return context.surface === "viewer" ? "viewer" : "hub";
}

/** True for addresses only this machine can reach (IPv4/IPv6 loopback, incl. a mapped `::ffff:`). */
export function isLoopbackAddress(host: string): boolean {
  const plain = host.startsWith("::ffff:") ? host.slice("::ffff:".length) : host;
  return plain === "::1" || plain === "localhost" || /^127\./.test(plain);
}
