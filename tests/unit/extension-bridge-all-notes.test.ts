/**
 * The real bridge (`bridge.ts`) against a page that wants the all-notes listing (FR-6.35): whatever a
 * page posts, the bridge never sends the worker the message that asks for it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ALL_NOTES_MESSAGE } from "../../extension/src/all-notes";

afterEach(() => vi.unstubAllGlobals());

describe("bridge", () => {
  it("never forwards a request for the all-notes listing", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("chrome", {
      runtime: {
        id: "own",
        sendMessage: async (message: unknown) => {
          sent.push(message);
          return { ok: true };
        },
      },
      storage: { local: { get: async () => ({}), set: async () => undefined, remove: async () => undefined } },
    });
    await import("../../extension/src/bridge");
    // An enabled layer with its overlay, so that the relay gate is open: the case with most access.
    const layer = document.createElement("bluepencil-notes");
    const overlay = document.createElement("div");
    overlay.className = "bp-root";
    document.body.append(layer, overlay);

    const post = (data: unknown) =>
      window.dispatchEvent(new MessageEvent("message", { data, source: window, origin: location.origin }));
    for (const source of ["bluepencil-page", "bluepencil-extension"]) {
      for (const kind of [ALL_NOTES_MESSAGE, "list-all-notes", "fetch", "toggle", "request-mount", "storage", "mounted"]) {
        post({ source, kind, type: ALL_NOTES_MESSAGE, requestId: "r1", request: { type: ALL_NOTES_MESSAGE } });
      }
    }
    post({ type: ALL_NOTES_MESSAGE });
    await Promise.resolve();

    const types = sent.map((message) => (message as { type?: string }).type);
    expect(types).toContain("bluepencil:fetch");
    expect(types).not.toContain(ALL_NOTES_MESSAGE);
  });
});
