/**
 * The bridge's gate: when a document may use the hub relay at all
 * (docs/specs/extension-relay-origin-binding.md, "End of access").
 */
import { beforeEach, describe, expect, it } from "vitest";

import { createRelayGate, type RelayGate } from "../../extension/src/relay-gate";

let gate: RelayGate;
let layer: HTMLElement;
let root: HTMLElement;

/** What a working layer leaves in the document: the element, and the overlay root it renders. */
function overlay(): HTMLElement {
  const node = document.createElement("div");
  node.className = "bp-root";
  return node;
}

beforeEach(() => {
  document.body.innerHTML = "";
  gate = createRelayGate(document);
  layer = document.createElement("bluepencil-notes");
  root = overlay();
  document.body.append(root);
});

describe("relay gate", () => {
  it("stays shut until an enabled layer is in the document", () => {
    expect(gate.allows()).toBe(false);
    document.body.append(layer);
    expect(gate.allows()).toBe(true);
    expect(gate.allows()).toBe(true);
  });

  it("stays shut while the element shows no overlay", () => {
    root.remove();
    document.body.append(layer);
    expect(gate.allows()).toBe(false);
    document.body.append(root);
    expect(gate.allows()).toBe(true);
  });

  it("closes when the layer is switched off, and switching it on again does not reopen it", () => {
    document.body.append(layer);
    expect(gate.allows()).toBe(true);
    layer.setAttribute("enabled", "false");
    layer.setAttribute("enabled", "true");
    expect(gate.allows()).toBe(false);
  });

  it("notices a switch-off that happened between two requests", async () => {
    document.body.append(layer);
    gate.allows();
    layer.setAttribute("enabled", "false");
    await Promise.resolve();
    layer.setAttribute("enabled", "true");
    await Promise.resolve();
    expect(gate.allows()).toBe(false);
  });

  it("closes when the layer was removed; a look-alike element does not reopen it", () => {
    document.body.append(layer);
    gate.allows();
    layer.remove();
    document.body.append(document.createElement("bluepencil-notes"));
    expect(gate.allows()).toBe(false);
  });

  it("survives a move within the page", () => {
    document.body.append(layer);
    gate.allows();
    const container = document.createElement("div");
    document.body.append(container);
    container.append(layer);
    expect(gate.allows()).toBe(true);
  });

  it("opens again only through arm()", () => {
    document.body.append(layer);
    gate.allows();
    gate.close();
    expect(gate.allows()).toBe(false);
    gate.arm();
    expect(gate.allows()).toBe(true);
  });

  describe("with more than one element (review finding 2a)", () => {
    let decoy: HTMLElement;

    beforeEach(() => {
      decoy = document.createElement("bluepencil-notes");
      document.body.append(decoy);
      expect(gate.allows()).toBe(true);
      document.body.prepend(layer);
    });

    it("closes when the layer that came later is switched off", () => {
      layer.setAttribute("enabled", "false");
      expect(gate.allows()).toBe(false);
    });

    it("closes when that layer was switched off and on again between two requests", () => {
      layer.setAttribute("enabled", "false");
      layer.setAttribute("enabled", "true");
      expect(gate.allows()).toBe(false);
    });

    it("closes when the layer that came later is removed", () => {
      expect(gate.allows()).toBe(true);
      layer.remove();
      expect(gate.allows()).toBe(false);
    });

    it("closes when it is removed before its first request, once the mount was reported", () => {
      gate.look();
      layer.remove();
      expect(gate.allows()).toBe(false);
    });
  });

  it("ignores an element that was off from the start, such as a host's own", () => {
    const host = document.createElement("bluepencil-notes");
    host.setAttribute("enabled", "false");
    document.body.append(host, layer);
    expect(gate.allows()).toBe(true);
  });

  describe("before the first request (review finding 2c)", () => {
    it("closes when the layer was switched off, and stays closed when it comes back on", () => {
      document.body.append(layer);
      layer.setAttribute("enabled", "false");
      expect(gate.allows()).toBe(false);
      layer.setAttribute("enabled", "true");
      expect(gate.allows()).toBe(false);
    });

    it("notices off and on without any request in between", () => {
      document.body.append(layer);
      layer.setAttribute("enabled", "false");
      layer.setAttribute("enabled", "true");
      expect(gate.allows()).toBe(false);
    });

    it("a gesture while every layer is off does not hand access to a later switch-on", () => {
      layer.setAttribute("enabled", "false");
      document.body.append(layer);
      gate.arm();
      layer.setAttribute("enabled", "true");
      expect(gate.allows()).toBe(false);
      gate.arm();
      expect(gate.allows()).toBe(true);
    });
  });

  // The real element: `blueprint.disable()` changes no attribute, only the overlay root goes.
  describe("switched off through the element's API (review finding 2b)", () => {
    type Live = HTMLElement & { blueprint: { enable(): void; disable(): void; destroy(): Promise<void> }; destroy(): void };
    let live: Live;

    beforeEach(async () => {
      root.remove();
      await import("../../src/element/index");
      live = document.createElement("bluepencil-notes") as Live;
      live.setAttribute("adapter", "memory");
      live.setAttribute("identity", "anonymous");
      document.body.append(live);
    });

    it.each([
      ["blueprint.disable()", () => live.blueprint.disable()],
      ["blueprint.destroy()", () => void live.blueprint.destroy()],
      ["element.destroy()", () => live.destroy()],
    ])("closes after %s", (_name, off) => {
      expect(gate.allows()).toBe(true);
      off();
      expect(gate.allows()).toBe(false);
    });

    it("closes although another overlay is still there", () => {
      document.body.append(overlay());
      expect(gate.allows()).toBe(true);
      live.blueprint.disable();
      expect(gate.allows()).toBe(false);
    });

    it("notices it between two requests, also before the first one", async () => {
      gate.look();
      live.blueprint.disable();
      await Promise.resolve();
      live.blueprint.enable();
      expect(gate.allows()).toBe(false);
    });

    it("does not take a rebuild or a move for a switch-off", async () => {
      expect(gate.allows()).toBe(true);
      live.setAttribute("language", "de");
      const container = document.createElement("div");
      document.body.append(container);
      container.append(live);
      await Promise.resolve();
      expect(gate.allows()).toBe(true);
    });
  });
});
