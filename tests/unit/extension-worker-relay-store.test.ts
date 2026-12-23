/**
 * @vitest-environment node — headless suite: no DOM access.
 *
 * The hub relay at the level of the real worker listener: `sw.ts` is imported against a stubbed
 * `chrome`, and the registered `onMessage` listener receives what the bridge would send.
 *
 * The relay attaches the stored credential, so it may only act while the user has the hub store
 * selected. Endpoint, token and host grant all survive a switch back to a local store.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const ENDPOINT = "https://hub.example/api/v1/bluepencil";

type Listener = (
  message: unknown,
  sender: { tab?: { id?: number }; origin?: string },
  sendResponse: (reply: unknown) => void,
) => boolean;

async function relayWith(store: string): Promise<{ reply: unknown; fetched: unknown[][] }> {
  let listener: Listener | undefined;
  const fetched: unknown[][] = [];
  const settings = { store, endpoint: ENDPOINT, auth: "secret", token: "stored-secret" };

  vi.resetModules();
  vi.stubGlobal("self", {});
  vi.stubGlobal("chrome", {
    runtime: { id: "own", onMessage: { addListener: (cb: Listener) => (listener = cb) } },
    action: { onClicked: { addListener: () => undefined } },
    commands: { onCommand: { addListener: () => undefined } },
    storage: { local: { get: async () => ({ "bluepencil:settings": settings }) } },
    permissions: { contains: async () => true },
  });
  vi.stubGlobal("fetch", async (...args: unknown[]) => {
    fetched.push(args);
    return new Response("[]", { status: 200 });
  });

  await import("../../extension/src/sw");

  const reply = await new Promise((resolve) => {
    listener?.(
      {
        type: "bluepencil:fetch",
        request: { method: "GET", url: `${ENDPOINT}/notes`, headers: {} },
      },
      { tab: { id: 7 }, origin: "https://page.example" },
      resolve,
    );
  });
  return { reply, fetched };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("worker hub relay follows the selected store", () => {
  it("performs the request with the credential while the hub store is selected", async () => {
    const { reply, fetched } = await relayWith("http");

    expect(reply).toMatchObject({ ok: true });
    expect(fetched).toHaveLength(1);
    expect(JSON.stringify(fetched[0])).toContain("stored-secret");
  });

  it.each(["chromeStorage", "localStorage", "memory"])(
    "refuses without any request when the store is %s",
    async (store) => {
      const { reply, fetched } = await relayWith(store);

      expect(fetched).toEqual([]);
      expect(reply).toMatchObject({ ok: false });
    },
  );
});
