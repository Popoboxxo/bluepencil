/**
 * Hub mode offers no delete (docs/specs/extension-relay-origin-binding.md, "Deleting").
 */
import { afterEach, describe, expect, it } from "vitest";

import { hideDeleteOn } from "../../extension/src/hub-delete";
import { createMemoryAdapter } from "../../src/adapters/memory";
import { defineBluepencilElement, registerAdapter } from "../../src/element/index";

afterEach(() => {
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});

function panelWithNote(prepare: (layer: Element) => void): { layer: Element; button: () => Element | undefined } {
  const layer = document.createElement("bluepencil-notes");
  layer.setAttribute("adapter", "memory");
  prepare(layer);
  document.body.append(layer);
  const root = (): Element | undefined => [...document.querySelectorAll(".bp-root")].at(-1);
  return { layer, button: () => root()?.querySelector('[data-bp-action="delete"]') ?? undefined };
}

async function withNote(layer: Element): Promise<void> {
  const { blueprint } = layer as unknown as {
    blueprint: { store: { create(draft: unknown): Promise<unknown> } };
  };
  await blueprint.store.create({ type: "text", body: "x", anchor: { selector: "body" } });
  [...document.querySelectorAll<HTMLElement>('[data-bp-action="panel"]')].at(-1)?.click();
}

describe("delete in hub mode", () => {
  it("is hidden on the extension's layer, also after off and on, and kept on a page's own layer", async () => {
    defineBluepencilElement();
    registerAdapter("memory", () => createMemoryAdapter());

    const host = panelWithNote(() => undefined);
    await withNote(host.layer);
    const hostButton = host.button();
    expect(hostButton).toBeDefined();

    const own = panelWithNote((layer) => hideDeleteOn(layer, document));
    await withNote(own.layer);
    expect(getComputedStyle(own.button() as Element).display).toBe("none");
    expect(getComputedStyle(hostButton as Element).display).not.toBe("none");

    own.layer.setAttribute("enabled", "false");
    own.layer.setAttribute("enabled", "true");
    [...document.querySelectorAll<HTMLElement>('[data-bp-action="panel"]')].at(-1)?.click();
    expect(getComputedStyle(own.button() as Element).display).toBe("none");
  });
});
