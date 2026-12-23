/**
 * The project icon for the pages the hub serves itself.
 *
 * The artwork is `extension/icons/icon.svg` (cropped like its small renders); it is repeated here
 * because the hub ships as one file and serves no static assets. `tests/unit/brand.test.ts` fails
 * when the two drift apart. No `style` attribute and no id: the mark has to work under the strict
 * page policies and be harmless inside any document.
 */
const SHAPES =
  '<g transform="translate(64 64) rotate(-45)">' +
  '<path d="M-54 0 L-28 -16 H46 Q54 -16 54 -8 V8 Q54 16 46 16 H-28 Z" fill="#ffffff" stroke="#ffffff" stroke-width="8" stroke-linejoin="round"/>' +
  '<path d="M-54 0 L-28 -16 V16 Z" fill="#f2c48d"/>' +
  '<path d="M-54 0 L-41 -8 V8 Z" fill="#12327a"/>' +
  '<rect x="-28" y="-16" width="58" height="32" fill="#2563eb"/>' +
  '<rect x="-28" y="-16" width="58" height="10" fill="#5b8dff"/>' +
  '<rect x="-28" y="6" width="58" height="10" fill="#1d4ed8"/>' +
  '<rect x="30" y="-16" width="10" height="32" fill="#cbd5e1"/>' +
  '<path d="M40 -16 H46 Q54 -16 54 -8 V8 Q54 16 46 16 H40 Z" fill="#12327a"/>' +
  "</g>";

const VIEW_BOX = "14 14 100 100";

/** Decorative inline mark for a page heading; allowed by every page policy, `img-src 'none'` included. */
export const BRAND_MARK = `<svg class="bp-mark" aria-hidden="true" focusable="false" width="24" height="24" viewBox="${VIEW_BOX}">${SHAPES}</svg>`;

/** Aligns {@link BRAND_MARK} with the heading text. */
export const BRAND_MARK_CSS = ".bp-mark { vertical-align: -.3em; margin-right: .4rem; }";

/**
 * Favicon as a `data:` URI. Only for pages whose policy allows such an image: the login page and the
 * launcher forbid every image, and their policy is not widened for a favicon.
 */
export const BRAND_FAVICON = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEW_BOX}">${SHAPES}</svg>`,
)}">`;
