/**
 * When a document may use the hub relay at all (docs/specs/extension-relay-origin-binding.md).
 *
 * The page keeps its message channel to the bridge until it is reloaded, so without this gate a script
 * could go on using the hub after the overlay was switched off or removed. The gate lives in the
 * bridge's isolated world: a page can change the DOM it looks at, but not its state.
 *
 * It opens for an enabled layer that shows its overlay, and it closes for good — until `arm()`, which
 * only a toolbar click or the keyboard shortcut reaches — as soon as *any* layer it saw is switched
 * off, removed or without its overlay. Any, not all: which of several elements is the extension's own
 * is something only the page's world could say.
 *
 * What it cannot do: tell the layer's own requests from those of another script while the layer is on,
 * or stop a hostile script from keeping up the appearance of an enabled layer. The switch-off that goes
 * through the extension therefore does not rely on the DOM: the worker calls `close()` itself (`sw.ts`).
 */
export interface RelayGate {
  /** A user gesture: allow the relay again as soon as an enabled layer is there. */
  arm(): void;
  /** End access until the next gesture. */
  close(): void;
  /** Take note of the layers that are there now. Called when a mount is reported and on every request. */
  look(): void;
  /** Ask per request. */
  allows(): boolean;
}

/** Where the bridge keeps its gate in the isolated world; the worker reaches it through this name. */
export const RELAY_GATE_KEY = "__bluepencilRelayGate";

const LAYER = "bluepencil-notes";
/**
 * The overlay a running layer renders (`src/ui/layer.ts`). `blueprint.disable()` and `destroy()` change
 * no attribute, and this world cannot call into the element; that its root goes is all there is to see.
 */
const OVERLAY = ".bp-root";
const isOn = (layer: Element): boolean => layer.getAttribute("enabled") !== "false";

export function createRelayGate(doc: Document): RelayGate {
  let closed = false;
  /** Layers seen switched on since the last gesture. One that was off all along is not watched. */
  const layers = new Set<Element>();
  /** The most overlays seen at once. A count, because a rebuild or a move replaces the root node. */
  let overlays = 0;

  const observer = new MutationObserver(check);

  /** The old value is what shows a switch-off that was undone before anyone looked. */
  function switchedOff(record: MutationRecord): boolean {
    if (record.type !== "attributes") return false;
    const target = record.target as Element;
    return target.localName === LAYER && (record.oldValue === "false" || !isOn(target));
  }

  function check(records: MutationRecord[]): void {
    if (closed) return;
    if (
      records.some(switchedOff) ||
      [...layers].some((layer) => !layer.isConnected || !isOn(layer)) ||
      doc.querySelectorAll(OVERLAY).length < overlays
    ) {
      close();
    }
  }

  function reset(): void {
    observer.disconnect();
    layers.clear();
    overlays = 0;
  }

  function close(): void {
    reset();
    closed = true;
  }

  function look(): void {
    check(observer.takeRecords());
    if (closed) return;
    for (const layer of doc.querySelectorAll(LAYER)) if (isOn(layer)) layers.add(layer);
    const roots = doc.querySelectorAll(OVERLAY);
    overlays = roots.length;
    // Only the overlay's own container, never the whole tree: this runs on pages of any size.
    for (const root of roots) if (root.parentNode !== null) observer.observe(root.parentNode, { childList: true });
  }

  function arm(): void {
    reset();
    closed = false;
    // On the document, so that a layer added later is covered from its first moment.
    observer.observe(doc, { attributes: true, attributeFilter: ["enabled"], attributeOldValue: true, subtree: true });
    look();
  }

  arm();
  return {
    arm,
    close,
    look,
    allows(): boolean {
      look();
      if (!closed && layers.size === 0 && doc.querySelector(LAYER) !== null) close();
      return !closed && layers.size > 0 && overlays > 0;
    },
  };
}
