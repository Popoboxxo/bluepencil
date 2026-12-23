/**
 * Take "Delete note" off the extension's own layer in hub mode.
 *
 * The relay refuses deletes (docs/specs/extension-relay-origin-binding.md). The layer removes a note
 * from its list before it asks the store, so an offered delete would look like it worked and the note
 * would be back after the next load. The button is therefore not shown at all.
 *
 * It is done from here, not in the element: only the extension's relay has this limit, and a page's own
 * embed keeps its button. Hence the class on this layer's root instead of a rule for every layer.
 */

/** Marks the root of a layer whose store cannot delete. */
export const NO_DELETE_CLASS = "bp-hub-no-delete";

const RULE = `.${NO_DELETE_CLASS} [data-bp-action="delete"]{display:none !important}`;

/** A constructed sheet passes a page's `style-src`; the element is the fallback without one. */
function addRule(doc: Document): void {
  if ("adoptedStyleSheets" in doc) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(RULE);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    return;
  }
  const style = (doc as Document).createElement("style");
  style.textContent = RULE;
  (doc as Document).head.append(style);
}

/**
 * Call before `layer` is put into the document: roots that already exist belong to somebody else.
 *
 * The root is rebuilt on every enable, so it is marked on every `bp-enabled`, which the element
 * dispatches right after the root was added.
 */
export function hideDeleteOn(layer: Element, doc: Document): void {
  const foreign = new WeakSet<Element>(doc.querySelectorAll(".bp-root"));
  addRule(doc);
  layer.addEventListener("bp-enabled", () => {
    const own = [...doc.querySelectorAll(".bp-root")].filter((root) => !foreign.has(root)).at(-1);
    own?.classList.add(NO_DELETE_CLASS);
  });
}
