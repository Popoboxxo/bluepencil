/**
 * Make the emitted declarations resolvable under `moduleResolution: nodenext`.
 *
 * tsc copies relative specifiers verbatim into `.d.ts` files. The sources are written for bundler
 * resolution (no extensions), which Node's ESM rules reject: a consumer then sees "has no exported
 * member" for everything that is re-exported. The `.js` forms added here resolve under both modes.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Comments are matched first so that example code inside JSDoc is left alone.
const TOKEN = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\bdeclare\s+module\s+)(["'])(\.\.?(?:\/[^"'\n]*)?)\3/g;

/** The `.js` form of one relative specifier, as seen from the directory of the declaring file. */
function resolvedSpecifier(dir, specifier) {
  const bare = specifier.replace(/\/$/, "").replace(/\.(?:js|ts)$/, "");
  if (existsSync(resolve(dir, `${bare}.d.ts`))) return `${bare}.js`;
  if (existsSync(resolve(dir, bare, "index.d.ts"))) return `${bare}/index.js`;
  if (specifier.endsWith(".json") && existsSync(resolve(dir, specifier))) return specifier;
  throw new Error(`declaration import "${specifier}" in ${dir} has no matching .d.ts`);
}

/** Rewrite every relative specifier in the `.d.ts` files below `root`, in place. */
export function rewriteDeclarationSpecifiers(root) {
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".d.ts")) continue;
    const file = join(entry.parentPath, entry.name);
    const source = readFileSync(file, "utf8");
    const output = source.replace(TOKEN, (match, comment, lead, quote, specifier) =>
      comment ? match : `${lead}${quote}${resolvedSpecifier(dirname(file), specifier)}${quote}`,
    );
    if (output !== source) writeFileSync(file, output, "utf8");
  }
}
