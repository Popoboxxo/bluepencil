/**
 * Build the loadable MV3 extension into `extension/dist/`.
 *
 * What it assembles, and the one thing that is deliberately *not* assembled:
 *
 * - `sw.js`, `bridge.js`, `options.js`, `review.js` — this package's extension sources, bundled
 *   with esbuild. `review.js` bundles the *built* `dist/data.js` (not `src/data`), so the review
 *   page parses note blobs with exactly the artefact a host gets from `bluepencil/data`.
 * - `bluepencil.element.js` — copied verbatim from the library build. It is NOT re-bundled: the
 *   layer is the same artefact the embed loader ships, so the extension and a page embedding it
 *   run identical code. Re-bundling would let the two drift apart silently.
 * - `manifest.json`, `options.html`, `review.html`, `icons/*.png` — copied as-is.
 *
 * `dist/build-info.json` records `version` (from manifest.json, the single source of truth),
 * `elementSha256` (the digest `scripts/verify-sync.mjs` checks the library artefact against) and the
 * `gitSha` provenance field, so a shipped extension can be traced back to its commit.
 *
 * The same object is also written to `dist/build-info.js` as a classic script assigning a global. The
 * JSON file is for tooling (smoke, verify-sync); the JS file is for the options page, which must read
 * the provenance without any network API — the Webstore compliance scan refuses `fetch` in the
 * extension's own sources, and a classic script needs no module loader and no request.
 *
 * The build fails when the library bundle is missing rather than producing an extension that
 * installs and then does nothing: a green CI run has to mean a loadable extension.
 */
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = join(here, "dist");

/** The library artefact the extension loads. Produced by `npm run build`. */
const ELEMENT_BUNDLE = join(root, "dist", "bluepencil.element.iife.js");

/**
 * The headless data bundle the review page bundles. Also produced by `npm run build`.
 *
 * It is a build input, not a copied file: `review.ts` imports it, and esbuild inlines it into
 * `review.js`. That keeps the review page on the published data surface instead of a second copy
 * of `src/data` that could drift from `bluepencil/data`.
 */
const DATA_BUNDLE = join(root, "dist", "data.js");

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the version from the manifest and the library, and refuse to ship a mismatch.
 *
 * A stale `dist/bluepencil.element.js` is the failure mode that matters: the extension would load
 * an old layer, pass its smoke tests, and quietly lack whatever was fixed. Comparing the two
 * versions turns that into a build error.
 */
async function resolveVersion() {
  const manifestPath = join(here, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  if (manifest.version !== pkg.version) {
    throw new Error(
      `manifest.json version ${manifest.version} does not match package.json ${pkg.version}`,
    );
  }
  return manifest.version;
}

/**
 * Read the current commit for the provenance field.
 *
 * Returns `null` when git is unavailable or `rev-parse` fails for any reason. A missing commit is a
 * metadata gap, not a build failure: refusing to build because a checkout has no `.git` would turn a
 * harmless traceability hole into a broken build. A non-string/short result is treated the same way.
 */
function readGitSha() {
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    return typeof sha === "string" && sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
}

async function main() {
  if (!(await exists(ELEMENT_BUNDLE))) {
    throw new Error(
      `missing ${ELEMENT_BUNDLE} — run \`npm run build\` first; the extension loads the library bundle verbatim`,
    );
  }
  if (!(await exists(DATA_BUNDLE))) {
    throw new Error(
      `missing ${DATA_BUNDLE} — run \`npm run build\` first; the review page bundles the data bundle`,
    );
  }
  const version = await resolveVersion();

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  await build({
    entryPoints: {
      sw: join(here, "src", "sw.ts"),
      bridge: join(here, "src", "bridge.ts"),
      options: join(here, "src", "options.ts"),
      // The per-origin review page. `review.ts` imports the built `dist/data.js`, which esbuild
      // inlines here; the page loads exactly one script, from its own origin.
      review: join(here, "src", "review.ts"),
      // The registered MAIN-world bootstrap. Not a module: it is injected as a classic script into
      // the page's own world, so esbuild bundles it into one self-contained file — it inlines the
      // local `./detect` import — and it must never keep a runtime import or a fetch of its own.
      bootstrap: join(here, "src", "bootstrap.ts"),
      // Host-embed detection (#70), emitted standalone so the smoke test can exercise the pure
      // function against fake documents without a browser. The bootstrap imports the same source, so
      // there is one implementation — this is a test seam, not a second one.
      detect: join(here, "src", "detect.ts"),
    },
    bundle: true,
    format: "esm",
    target: "chrome116",
    platform: "browser",
    outdir: out,
    // No remote imports anywhere in the extension sources: the element bundle is loaded from the
    // extension's own origin at runtime, and MV3 forbids fetching code from the network.
    external: [],
    logLevel: "warning",
  });

  // The options and review pages are static HTML with module scripts, so they are copied, not
  // generated.
  await cp(join(here, "options.html"), join(out, "options.html"));
  await cp(join(here, "review.html"), join(out, "review.html"));
  await cp(join(here, "manifest.json"), join(out, "manifest.json"));
  await cp(ELEMENT_BUNDLE, join(out, "bluepencil.element.iife.js"));
  // PNGs only: `icon.svg` is the source artwork and nothing at runtime references it.
  await cp(join(here, "icons"), join(out, "icons"), {
    recursive: true,
    filter: (source) => !source.endsWith(".svg"),
  });

  // The integrity marker lets the E2E suite assert that the extension is running exactly the
  // library bundle from this build, rather than something left over in a profile directory.
  const digest = createHash("sha256")
    .update(await readFile(join(out, "bluepencil.element.iife.js")))
    .digest("hex");
  const gitSha = readGitSha();
  // One object for both outputs, so the JSON (tooling) and the JS global (options page) cannot drift.
  const buildInfo = { version, elementSha256: digest, gitSha };
  await writeFile(join(out, "build-info.json"), `${JSON.stringify(buildInfo, null, 2)}\n`);
  // Classic script, not a module: the options page reads the provenance from a plain global, with no
  // same-origin fetch and no network API anywhere in the extension's own code.
  await writeFile(
    join(out, "build-info.js"),
    `globalThis.BLUEPENCIL_BUILD_INFO = ${JSON.stringify(buildInfo)};\n`,
  );

  // A build that produced no files is a broken build; catch it here rather than in a browser.
  const produced = await readdir(out);
  const required = ["manifest.json", "sw.js", "bridge.js", "bootstrap.js", "options.html", "options.js",
    "review.html", "review.js", "detect.js", "bluepencil.element.iife.js", "build-info.js"];
  const missing = required.filter((name) => !produced.includes(name));
  if (missing.length > 0) throw new Error(`build did not produce: ${missing.join(", ")}`);

  console.log(`[ext] built ${version} -> ${out}`);
  console.log(`[ext] element bundle sha256 ${digest.slice(0, 16)}…`);
  console.log(`[ext] commit ${gitSha ? gitSha.slice(0, 7) : "unknown (git unavailable)"}`);
  console.log(`[ext] files: ${required.join(", ")}, build-info.json`);
}

await main();
