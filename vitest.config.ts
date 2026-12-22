import { availableParallelism } from "node:os";

import { configDefaults, defineConfig } from "vitest/config";

/**
 * Worker cap for many-core hosts.
 *
 * Vitest's default is `availableParallelism() - 1` workers: 63 on a 64-core box. Each jsdom worker
 * builds its own window, and several suites spawn child processes (esbuild bundles, the hub, the
 * CLI) on top, so a full run oversubscribed the CPU — measured: the 20-cycle enable/disable test
 * went from 1.7 s alone to 14 s in the full run, and the slowest tests crossed the 5 s timeout
 * whenever other work shared the host. Wall time does not improve past ~16 workers (the suite is
 * bound by per-file environment set-up, not by test bodies), so more workers only add contention.
 * `--maxWorkers` on the CLI still overrides this.
 */
const MAX_WORKERS = Math.max(1, Math.min(16, Math.floor(availableParallelism() / 2)));

export default defineConfig({
  test: {
    // The suites are not homogeneous, and one global environment cannot serve them all.
    //
    // The browser-facing suites (ui, anchor, capture, attach, blueprint, ui-hydration, embed) need
    // jsdom. The Node-facing suites (journal, server, the three token suites, mint-token) need the
    // real Node builtins: under jsdom `os.tmpdir` and `pathToFileURL` are not callable, which fails
    // 14 tests on a clean checkout of main, and `node:crypto` carries only `default`, so
    // `createHmac` is `undefined`.
    //
    // Which suite needs which environment is declared by the suite itself, in a
    // `@vitest-environment node` docblock in its header. This used to be a list here
    // (`environmentMatchGlobs`), which Vitest 5 removed — and the reasons for each entry lived in a
    // second place that could drift from the file. The docblock says it once, where it applies.
    //
    // version.test.ts stays on jsdom: it reads the tree with `node:fs` *and* imports the element
    // build, which extends `HTMLElement`. It reaches `node:fs` through `createRequire` for the
    // same reason embed.test.ts reaches `node:vm` — under jsdom these builtin namespaces carry
    // only `default`, and a named import is `undefined` there.
    environment: "jsdom",
    include: ["tests/unit/**/*.test.ts"],
    // `.tmp/` holds scratch checkouts (e.g. `.tmp/main-clone`) with their own `tests/unit`. The
    // include glob is root-anchored and does not reach them today; the exclude keeps it that way.
    exclude: [...configDefaults.exclude, ".tmp/**"],
    maxWorkers: MAX_WORKERS,
    // Realistic budgets for a shared host. The 5 s default is a desktop-idle number: suites that
    // spawn a bundled hub or CLI already wait up to 10 s for the child internally, and a jsdom
    // suite's first test pays the cold module graph. A real hang still fails, just later.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    reporters: ["default"],
    restoreMocks: true,
    // Vitest 5 also clears recorded mock calls before every test (`clearMocks: true` is the new
    // default). That is the safer default and this suite passes with it: nothing here asserts on a
    // call an earlier test recorded.
    globals: false,
    // Coverage is informational (AC-F09): there is no threshold, no CI gate and no per-file
    // budget. It stays off for plain `npm test` so the gate keeps its runtime; opt in with
    // `npm run test:coverage` (`vitest run --coverage`), which flips `enabled` on the CLI.
    // `json-summary` writes coverage/coverage-summary.json (gitignored) so a run can be read
    // without scraping the text table.
    coverage: {
      enabled: false,
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "coverage",
    },
  },
});
