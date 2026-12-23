/**
 * @vitest-environment node — headless suite: no DOM access.
 *
 * Switching off closes the hub relay from the worker, in the bridge's own world
 * (docs/specs/extension-relay-origin-binding.md, "End of access"). The page controls the DOM the gate
 * watches, so a switch-off must not depend on the page's DOM showing it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { RELAY_GATE_KEY } from "../../extension/src/relay-gate";

interface Injection {
  world: "MAIN" | "ISOLATED";
  func: (...args: unknown[]) => void;
  args: unknown[];
}
type Listener = (message: unknown, sender: unknown, sendResponse: (reply: unknown) => void) => boolean;

/** Sends the toggles to the real worker in one turn; an ISOLATED injection runs against a recorded gate. */
async function toggle(states: boolean | boolean[], isolatedFails = false): Promise<{ log: string[]; reply: unknown }> {
  const log: string[] = [];
  let listener: Listener | undefined;
  vi.resetModules();
  vi.stubGlobal("self", {});
  vi.stubGlobal(RELAY_GATE_KEY, { arm: () => log.push("arm"), close: () => log.push("close") });
  vi.stubGlobal("chrome", {
    runtime: { id: "own", onMessage: { addListener: (cb: Listener) => (listener = cb) } },
    action: { onClicked: { addListener: () => undefined } },
    commands: { onCommand: { addListener: () => undefined } },
    scripting: {
      executeScript: async ({ world, func, args }: Injection) => {
        if (world === "MAIN") log.push(`page:${String(args[0])}`);
        else if (isolatedFails) throw new Error("no such world");
        else func(...args);
        return [];
      },
    },
  });
  await import("../../extension/src/sw");
  const replies = await Promise.all(
    [states].flat().map(
      (enabled) =>
        new Promise((resolve) => {
          listener?.({ type: "bluepencil:toggle", enabled }, { tab: { id: 7 } }, resolve);
        }),
    ),
  );
  return { log, reply: replies[0] };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("toggle and the relay gate", () => {
  it("closes the gate before the page is told to switch off", async () => {
    expect((await toggle(false)).log).toEqual(["close", "page:false"]);
  });

  it("does not touch the gate when switching on", async () => {
    expect((await toggle(true)).log).toEqual(["page:true"]);
  });

  it("keeps the order of a quick off and on", async () => {
    expect((await toggle([false, true])).log).toEqual(["close", "page:false", "page:true"]);
  });

  it("still switches the layer off when the gate cannot be reached", async () => {
    const { log, reply } = await toggle(false, true);
    expect(log).toEqual(["page:false"]);
    expect(reply).toMatchObject({ ok: true });
  });
});
