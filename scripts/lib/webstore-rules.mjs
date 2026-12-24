/**
 * Pure detection rules for the Chrome Web Store compliance scan (`scripts/webstore-compliance.mjs`).
 *
 * Kept side-effect-free so the vitest suite can pin them: a compliance gate that is only exercised
 * against the current tree cannot tell "the rule still catches a violation" from "the tree happens
 * to contain none". The CLI wrapper reads the files and calls these functions.
 *
 * No dependencies (NFR-4).
 */

/**
 * Does `source` inject a JavaScript **string** through `chrome.scripting.executeScript`?
 *
 * The store forbids remote/string code, and only `files` and `func` may appear in the injection
 * descriptor. The naive rule — "any `code:` anywhere in the worker" — was a false positive for a
 * protocol field that happens to be called `code` (CR-116-04), which is why the scan is scoped to
 * the argument list of each `executeScript(...)` call.
 *
 * The span is taken by counting parentheses from the opening one, so a nested call in the
 * descriptor (`target: { tabId: pick() }`) does not end it early. Parentheses inside string
 * literals are not parsed: an unbalanced one can only widen the span (a loud false positive), never
 * hide a `code:` that precedes the string it appears in.
 *
 * @param {string} source JavaScript source, comments already stripped is fine but not required
 * @returns {boolean} true when an `executeScript` call carries a `code` property
 */
export function injectsCodeString(source) {
  if (typeof source !== "string" || source.length === 0) return false;
  const call = /executeScript\s*\(/g;
  let match;
  while ((match = call.exec(source)) !== null) {
    const start = match.index + match[0].length;
    const args = source.slice(start, endOfArguments(source, start));
    // A `code` entry, long or short form: `{ code: "…" }` and `{ code }` are the same injection.
    if (/[{,]\s*code\s*[:,}]/.test(args)) return true;
  }
  return false;
}

/** Index of the parenthesis that closes the call whose arguments begin at `start`. */
function endOfArguments(source, start) {
  let depth = 1;
  let index = start;
  for (; index < source.length && depth > 0; index += 1) {
    const char = source[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
  }
  return index - 1;
}

/**
 * Does a module that is handed a `fetch` send anything outside `runHubRequest(...)`?
 *
 * `hub-apps.ts` may contact the user's hub, but only through that function: it applies the host grant,
 * the cleartext refusal and the limits. The injected `fetchImpl` may therefore be called only within
 * its arguments. A module without a `runHubRequest` call is reported too: the rule would prove nothing.
 *
 * @param {string} source module source with comments stripped
 * @returns {boolean} true when a request can leave the module another way
 */
export function bypassesHubRequest(source) {
  const call = /\brunHubRequest\s*\(/g;
  let outside = "";
  let from = 0;
  let match;
  while ((match = call.exec(source)) !== null) {
    const start = match.index + match[0].length;
    outside += source.slice(from, start);
    from = endOfArguments(source, start);
    call.lastIndex = from;
  }
  if (from === 0) return true;
  outside += source.slice(from);
  return /\bfetch(?:Impl)?\s*\(/.test(outside);
}

/** The sizes the store and the toolbar expect; 128 is the one the listing requires. */
export const ICON_SIZES = Object.freeze(["16", "32", "48", "128"]);

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Width and height from a PNG's IHDR chunk, or `null` when the bytes are not a PNG. */
function pngSize(bytes) {
  if (bytes.length < 24 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Every way the manifest's `icons` and `action.default_icon` can be wrong.
 *
 * @param {{ icons?: Record<string, string>, action?: { default_icon?: Record<string, string> } }} manifest
 * @param {(path: string) => Uint8Array | undefined} read bytes of a package-relative file
 * @returns {string[]} one message per problem; empty when the icons are complete
 */
export function iconProblems(manifest, read) {
  const problems = [];
  const sets = [
    ["icons", manifest.icons],
    ["action.default_icon", manifest.action?.default_icon],
  ];
  for (const [key, set] of sets) {
    for (const size of ICON_SIZES) {
      const path = set?.[size];
      if (typeof path !== "string") {
        problems.push(`${key}["${size}"] is not declared`);
        continue;
      }
      const bytes = read(path);
      if (bytes === undefined) {
        problems.push(`${key}["${size}"]: ${path} is missing`);
        continue;
      }
      const actual = pngSize(bytes);
      if (actual === null) problems.push(`${key}["${size}"]: ${path} is not a PNG`);
      else if (actual.width !== Number(size) || actual.height !== Number(size)) {
        problems.push(`${key}["${size}"]: ${path} is ${actual.width}x${actual.height}`);
      }
    }
  }
  return problems;
}
