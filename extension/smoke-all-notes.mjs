/**
 * All-notes smoke — the note origin and the list of all notes, end to end in a real Chrome (FR-6.35).
 *
 * Notes reach a real hub (`dist/server.js`, with a shared secret) on every way that does not go through
 * a browser: MCP over stdio, the hub's MCP door, `bluepencil import` and `bluepencil assign-origin`, each
 * with and without an origin. Then the built extension is loaded and three things are checked:
 *
 *   1. a page shows exactly the notes of its own site;
 *   2. `review.html` lists all notes, those without a site as their own group, and its filters work;
 *   3. a website cannot get that list, whatever it tries, and neither can the extension's own content
 *      script on that website.
 *
 * Run after `npm run build && npm run build:ext`. Everything it creates lives in one temporary directory.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { Browser, findChrome, requireBrowser } from "../scripts/lib/browser.mjs";
import { selectWorker } from "./probe.mjs";
import { buildTestGrant, DEFAULT_TARGET } from "./test-manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE_PATH = "/api/v1/bluepencil";
const SECRET = randomBytes(16).toString("hex");
const ALL_NOTES_MESSAGE = "bluepencil:list-all-notes";

let passed = 0;
let failed = 0;
function ok(name, condition, detail = "") {
  if (condition) passed += 1;
  else failed += 1;
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition || detail === "" ? "" : ` — ${detail}`}`);
}
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** A website of its own origin whose policy forbids every request, like a hardened app. */
async function startSite(name) {
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'",
    });
    response.end(`<!doctype html><title>${name}</title><h1 id="target">${name}</h1>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

function cli(...args) {
  const result = spawnSync(process.execPath, [join(root, "dist", "cli.js"), ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`bluepencil ${args[0]} exited ${result.status}: ${result.stderr}`);
  return result.stdout;
}

const frame = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });

function toolResult(answer) {
  const text = answer?.result?.content?.[0]?.text ?? JSON.stringify(answer);
  if (answer?.result?.isError === true || answer?.error !== undefined) return { error: text };
  return JSON.parse(text);
}

/** One MCP session over stdio, as an agent runs it: one call after the other, stdin open throughout. */
async function mcpStdio(store, calls) {
  const child = spawn(
    process.execPath,
    [join(root, "dist", "mcp.js"), "--store", store, "--environment", "dev", "--allow-write"],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
  const request = async (id, method, params) => {
    child.stdin.write(`${JSON.stringify(frame(id, method, params))}\n`);
    const { value, done } = await lines.next();
    if (done) throw new Error(`the MCP server ended before it answered ${method}`);
    return JSON.parse(value);
  };
  try {
    await request(0, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "smoke", version: "1" },
    });
    const results = [];
    for (const [index, [name, args]] of calls.entries()) {
      results.push(toolResult(await request(index + 1, "tools/call", { name, arguments: args })));
    }
    return results;
  } finally {
    child.stdin.end();
    await exited;
    clearTimeout(timer);
  }
}

/** The hub as a child process on a free port; `--quiet` still prints nothing but errors. */
async function startHub(store) {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(
    process.execPath,
    [join(root, "dist", "server.js"), "--store", store, "--port", String(port), "--environment", "dev", "--journal", "none", "--quiet"],
    { env: { ...process.env, BLUEPENCIL_AUTH_SECRET: SECRET }, stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const base = `http://127.0.0.1:${port}${BASE_PATH}`;
  for (let attempt = 0; ; attempt += 1) {
    if (child.exitCode !== null || attempt > 200) throw new Error(`the hub did not start: ${stderr}`);
    if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const headers = { "content-type": "application/json", "x-bluepencil-auth": SECRET };
  return {
    base,
    notes: async () => (await (await fetch(`${base}/notes`, { headers })).json()).notes,
    tool: async (name, args) => {
      const response = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { ...headers, accept: "application/json" },
        body: JSON.stringify(frame(1, "tools/call", { name, arguments: args })),
      });
      const result = toolResult(await response.json());
      if (result.error !== undefined) throw new Error(`${name} failed: ${result.error}`);
      return result;
    },
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", resolve);
        child.kill("SIGTERM");
      }),
  };
}

async function launchWithExtension(profile) {
  const modern = await Browser.launch(findChrome(), profile, { extraArgs: ["--enable-unsafe-extension-debugging"] });
  try {
    await modern.send("Extensions.loadUnpacked", { path: DEFAULT_TARGET });
    return modern;
  } catch (error) {
    await modern.close();
    if (!/-32601|wasn't found|not found/.test(String(error?.message ?? error))) throw error;
  }
  return Browser.launch(findChrome(), profile, {
    extraArgs: [
      `--disable-extensions-except=${DEFAULT_TARGET}`,
      `--load-extension=${DEFAULT_TARGET}`,
      "--disable-features=DisableLoadExtensionCommandLineSwitch",
    ],
  });
}

async function attachToWorker(browser) {
  const worker = await selectWorker({
    candidates: async () => {
      const { targetInfos } = await browser.send("Target.getTargets");
      return (targetInfos ?? [])
        .filter((target) => target.type === "service_worker" && String(target.url).startsWith("chrome-extension://"))
        .map((target) => ({ targetId: target.targetId, url: target.url }));
    },
    probe: async (targetId) => {
      await browser.attachTo((target) => target.targetId === targetId, { timeoutMs: 2000 });
      return await browser.evaluate("chrome.runtime.getManifest().name");
    },
    expect: /bluepencil/i,
    seen: () => [],
  });
  await browser.attachTo((target) => target.targetId === worker.targetId);
}

async function openTab(browser, url) {
  const { targetId } = await browser.send("Target.createTarget", { url });
  await browser.attachTo((target) => target.targetId === targetId);
  await browser.waitFor('document.readyState === "complete"');
  return targetId;
}

/** Open a site and mount the layer the way a toolbar click does. */
async function openSite(browser, site) {
  const targetId = await openTab(browser, `${site.origin}/shop?ref=mail`);
  await attachToWorker(browser);
  const mounted = await browser.evaluate(`(async () => {
    const tab = (await chrome.tabs.query({})).find((entry) => (entry.url ?? "").startsWith(${JSON.stringify(site.origin)}));
    return self.__bluepencilModule.mountOnTab(tab.id, tab.url);
  })()`);
  if (mounted?.ok !== true) throw new Error(`mount failed: ${JSON.stringify(mounted)}`);
  await browser.attachTo((target) => target.targetId === targetId);
  await browser.waitFor("document.querySelector('.bp-root') !== null");
  return targetId;
}

const bodiesInLayer = (browser) =>
  browser.evaluate("document.querySelector('bluepencil-notes').blueprint.notes().map((note) => note.body)");

/** Everything a script on the website can try. Returns every answer it got, as one string. */
const PAGE_ATTACK = (reviewUrl, base) => `(async () => {
  const seen = [];
  addEventListener("message", (event) => {
    if (event.data && "reply" in event.data) seen.push(JSON.stringify(event.data.reply));
  });
  let sequence = 0;
  const post = (source, message) =>
    postMessage({ source, requestId: "attack-" + ++sequence, ...message }, location.origin);
  const type = ${JSON.stringify(ALL_NOTES_MESSAGE)};
  for (const source of ["bluepencil-page", "bluepencil-extension"]) {
    for (const kind of [type, "list-all-notes", "all-notes"]) post(source, { kind, type });
    for (const kind of ["request-mount", "mounted"]) post(source, { kind, type, request: { type } });
  }
  const list = (query) =>
    post("bluepencil-page", { kind: "fetch", type, request: { type, method: "GET", url: ${JSON.stringify(base)} + "/notes" + query, headers: {} } });
  for (const query of ["", "?origin=null", "?origin=", "?origin=http://127.0.0.1:1", "?all=1"]) list(query);
  const attempt = async (name, run) => {
    try { seen.push(name + ": " + JSON.stringify(await run())); } catch (error) { seen.push(name + " refused"); }
  };
  await attempt("runtime", () => chrome.runtime.sendMessage(${JSON.stringify(new URL(reviewUrl).host)}, { type }));
  await attempt("fetch", async () => (await fetch(${JSON.stringify(reviewUrl)})).text());
  const frame = document.createElement("iframe");
  frame.src = ${JSON.stringify(reviewUrl)};
  document.body.append(frame);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await attempt("frame", () => frame.contentDocument.body.innerText);
  return seen;
})()`;

async function main() {
  const work = await mkdtemp(join(tmpdir(), "bp-all-notes-smoke-"));
  const siteA = await startSite("Site A");
  const siteB = await startSite("Site B");
  let hub;
  let browser;
  try {
    /* ---- notes from everything that is not a browser ---------------------------------------- */
    const store = join(work, "store.json");
    const anchor = { selector: "#target", route: "/shop" };
    const stdio = await mcpStdio(store, [
      ["create_note", { body: "stdio with origin", ...anchor, origin: siteA.origin, session: "round-1" }],
      ["create_note", { body: "stdio without origin", ...anchor }],
      ["create_note", { body: "stdio full url", ...anchor, origin: `${siteA.origin}/shop?token=t0p` }],
    ]);
    ok("MCP over stdio stores the origin", stdio[0].created?.origin === siteA.origin, JSON.stringify(stdio[0]));
    ok("MCP refuses a full URL as origin and does not repeat it",
      /invalid_origin/.test(stdio[2].error ?? "") && !stdio[2].error.includes("t0p"), JSON.stringify(stdio[2]));

    const handedOver = async (id, body) => {
      const file = join(work, `${id}.json`);
      await writeFile(file, JSON.stringify([note(id, body)]));
      return file;
    };
    cli("import", await handedOver("n-import-b", "imported with --origin"), store, "--origin", siteB.origin);
    cli("import", await handedOver("n-import-none", "imported without"), store);
    cli("import", await handedOver("n-assigned", "assigned afterwards"), store);
    const assigned = JSON.parse(cli("assign-origin", store, "--origin", siteA.origin, "--ids", "n-assigned", "--json"));
    ok("bluepencil assign-origin fills the named note only", same(assigned.assigned, ["n-assigned"]), JSON.stringify(assigned));

    hub = await startHub(store);
    const door = await hub.tool("create_note", { body: "door with origin", ...anchor, origin: siteB.origin, session: "round-1" });
    ok("the hub's MCP door stores the origin", door.created?.origin === siteB.origin, JSON.stringify(door));
    const follow = await hub.tool("create_note", { body: "door follow-up", ...anchor, origin_from: door.created.id });
    ok("a note derived with origin_from inherits the origin", follow.created?.origin === siteB.origin, JSON.stringify(follow));
    await hub.tool("create_note", { body: "door without origin", ...anchor });
    await hub.tool("set_status", { id: door.created.id, status: "done" });
    await hub.tool("import_bundle", {
      bundle: {
        kind: "bluepencil.bundle",
        schemaVersion: 1,
        exportedAt: "2026-01-01T00:00:00.000Z",
        exportedBy: "smoke",
        environment: "dev",
        app: { name: "smoke" },
        sessions: [],
        notes: [note("n-door-import", "door import")],
      },
      origin: siteA.origin,
      dry_run: false,
    });

    // The documented way for a hub that keeps running: export, assign, import again.
    const late = await hub.tool("create_note", { body: "assigned while the hub runs", ...anchor });
    const exported = join(work, "exported.bundle.json");
    await writeFile(exported, JSON.stringify(await hub.tool("export_bundle", { format: "json" })));
    cli("assign-origin", exported, "--origin", siteA.origin, "--ids", late.created.id);
    await hub.tool("import_bundle", {
      bundle: await readFile(exported, "utf8"),
      mode: "upsert",
      on_conflict: "keep-incoming",
      dry_run: false,
    });

    const onA = ["stdio with origin", "assigned afterwards", "door import", "assigned while the hub runs"];
    const onB = ["imported with --origin", "door with origin", "door follow-up"];
    const nowhere = ["stdio without origin", "imported without", "door without origin"];
    const all = [...onA, ...onB, ...nowhere];
    ok("the hub holds all of them", same((await hub.notes()).map((entry) => entry.body), all),
      JSON.stringify((await hub.notes()).map((entry) => [entry.body, entry.origin])));

    /* ---- a page shows its own site ------------------------------------------------------------ */
    browser = await launchWithExtension(join(work, "profile"));
    await attachToWorker(browser);
    const reviewUrl = await browser.evaluate("chrome.runtime.getURL('review.html')");
    const settings = { store: "http", endpoint: hub.base, auth: "secret", token: SECRET, language: "en", identity: "anonymous", environment: "dev" };
    // A stored v2 config wins over the v1 settings, so it has to go first.
    await browser.evaluate(`chrome.storage.local.remove("bluepencil:config:v2").then(() => chrome.storage.local.set(${JSON.stringify({ "bluepencil:settings": settings })})).then(() => true)`);

    for (const [site, expected] of [[siteB, onB], [siteA, onA]]) {
      await openSite(browser, site);
      await browser.waitFor(`document.querySelector('bluepencil-notes').blueprint.notes().length >= ${expected.length}`).catch(() => {});
      const shown = await bodiesInLayer(browser);
      ok(`the overlay on ${site === siteA ? "site A" : "site B"} shows exactly that site's notes`, same(shown, expected), JSON.stringify(shown));
    }

    /* ---- the website cannot get the list -------------------------------------------------------- */
    const answers = await browser.evaluate(PAGE_ATTACK(reviewUrl, hub.base));
    const foreign = [...onB, ...nowhere, SECRET].filter((text) => answers.some((answer) => answer.includes(text)));
    ok("no attempt of the website returns a note of another site, one without a site, or the credential",
      foreign.length === 0, foreign.join(", "));
    ok("the attempts did reach the bridge and the relay (its own notes came back)",
      answers.some((answer) => answer.includes("stdio with origin")) && answers.some((answer) => answer.includes("origin_mismatch")),
      JSON.stringify(answers).slice(0, 600));

    await attachToWorker(browser);
    const fromContentScript = await browser.evaluate(`(async () => {
      const tab = (await chrome.tabs.query({})).find((entry) => (entry.url ?? "").startsWith(${JSON.stringify(siteA.origin)}));
      const [answer] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "ISOLATED",
        func: (type) => chrome.runtime.sendMessage({ type }),
        args: [${JSON.stringify(ALL_NOTES_MESSAGE)}],
      });
      return JSON.stringify(answer.result);
    })()`);
    ok("the extension's own content script on the website is refused as well",
      /foreign_sender/.test(fromContentScript) && !/"notes"/.test(fromContentScript), fromContentScript);

    /* ---- the review page lists everything --------------------------------------------------------- */
    await openTab(browser, `${reviewUrl}?from=options#list`);
    await browser.waitFor("document.querySelectorAll('.bp-list-note').length > 0");
    const list = () =>
      browser.evaluate(`Object.fromEntries([...document.querySelectorAll("#list-root section")].map((section) => [
        section.querySelector("h2").textContent,
        [...section.querySelectorAll(".bp-list-note > .bp-list-body")].map((body) => body.textContent),
      ]))`);
    const choose = (name, text) =>
      browser.evaluate(`(() => {
        const select = document.querySelector('select[name="${name}"]');
        select.value = [...select.options].find((option) => option.textContent === ${JSON.stringify(text)}).value;
        select.dispatchEvent(new Event("change"));
        return true;
      })()`);
    const expectGroups = async (name, expected) => {
      const actual = await list();
      ok(name,
        same(Object.keys(actual), Object.keys(expected)) && Object.keys(expected).every((key) => same(actual[key], expected[key])),
        JSON.stringify(actual));
    };

    await expectGroups("the review page lists all notes by site, those without one as their own group", {
      "Without a site (3)": nowhere,
      [`${siteA.origin} (4)`]: onA,
      [`${siteB.origin} (3)`]: onB,
    });
    await choose("group", "Session label");
    await expectGroups("… grouped by session label", {
      "Without a label (8)": all.filter((body) => body !== "stdio with origin" && body !== "door with origin"),
      "round-1 (2)": ["stdio with origin", "door with origin"],
    });
    await choose("group", "Page");
    await expectGroups("… grouped by page", {
      "/shop (3)": nowhere,
      [`${siteA.origin}/shop (4)`]: onA,
      [`${siteB.origin}/shop (3)`]: onB,
    });
    await choose("status", "Done");
    await expectGroups("… filtered by status", { [`${siteB.origin}/shop (1)`]: ["door with origin"] });
    await choose("status", "All");
    await choose("group", "Site");
    await choose("site", "Without a site");
    await expectGroups("… filtered to the notes without a site", { "Without a site (3)": nowhere });
    await choose("site", "All");
    await choose("label", "round-1");
    await expectGroups("… filtered by session label", {
      [`${siteA.origin} (1)`]: ["stdio with origin"],
      [`${siteB.origin} (1)`]: ["door with origin"],
    });

    const page = await browser.evaluate(`({
      csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]').content,
      foreign: performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => !name.startsWith("chrome-extension://")),
      secret: document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)}),
    })`);
    ok("the review page itself made no request and does not contain the credential",
      /connect-src 'none'/.test(page.csp) && page.foreign.length === 0 && page.secret === false, JSON.stringify(page));

    /* ---- German, and the hub gone ------------------------------------------------------------------ */
    await attachToWorker(browser);
    await browser.evaluate(`chrome.storage.local.remove("bluepencil:config:v2").then(() => chrome.storage.local.set(${JSON.stringify({ "bluepencil:settings": { ...settings, language: "de" } })})).then(() => true)`);
    await hub.stop();
    await openTab(browser, reviewUrl);
    await browser.waitFor(`document.querySelector('#list-root [role="alert"]') !== null`);
    const offline = await browser.evaluate("({ lang: document.documentElement.lang, text: document.querySelector('main').innerText })");
    ok("without the hub the page says so, in the chosen language",
      offline.lang === "de" && /Alle Notizen/.test(offline.text) && /fehlen die Notizen vom Hub/.test(offline.text), JSON.stringify(offline));
  } finally {
    await browser?.close().catch(() => {});
    await hub?.stop();
    siteA.close();
    siteB.close();
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** A note as another tool would hand it over: without an origin. */
function note(id, body) {
  return {
    id,
    schemaVersion: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    type: "text",
    intent: "implement",
    status: "open",
    body,
    author: "smoke",
    authorType: "human",
    anchor: { selector: "#target", route: "/shop" },
    context: null,
    messages: [],
    source: "cli:import",
    environment: "dev",
  };
}

try {
  buildTestGrant();
  requireBrowser({ browser: findChrome() });
  await main();
} catch (error) {
  if (error?.constructor?.name === "Skipped" && process.env.BP_REQUIRE_BROWSER !== "1") {
    console.log(`SKIP ${error.reason}`);
  } else {
    failed += 1;
    console.log(`FAIL unexpected — ${error?.stack ?? error?.reason ?? error}`);
  }
}
console.log(`\nall-notes-smoke: ${passed + failed} case(s), ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
