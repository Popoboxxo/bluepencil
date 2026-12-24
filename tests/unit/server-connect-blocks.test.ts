/**
 * Copy-ready connector blocks of the admin Connect tab (FR-6.36, AC 12-14).
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseConnectionBlock } from "../../extension/src/connection-block";
import { CONNECT_SCRIPT } from "../../server/connect-blocks";
import { collectDataAttributes, parseLoaderOptions } from "../../src/embed/attributes";
import { validateRegistry } from "../../src/federation/registry";

interface Input {
  base: string;
  environment: string;
  app: string;
  credential: "token" | "secret" | "none";
  oidc: boolean;
  token: string | null;
  deviceName?: string;
  apps?: { id: string; name: string; origins: string[] }[];
  viewer: { enabled: boolean; origin: string | null };
  scriptSrc: string;
}

interface Blocks {
  extension: { connection: { field: string; value: string }[]; profile: { field: string; value: string }[] };
  connection: string;
  mcpCli: string;
  mcpJson: string;
  scriptTag: string;
  initJs: string;
  cli: string;
  registry: string;
  registryExport: string;
  viewerUrl: string | null;
  bookmarkletUrl: string | null;
  notes: string[];
}

const bp = new Function(`${CONNECT_SCRIPT};return bpConnect;`)() as {
  baseFromAdminUrl(href: string): string;
  sh(value: string): string;
  attr(value: string): string;
  blocks(input: Input): Blocks;
};

const BASE = "https://hub.example.test/bluepencil";

function input(overrides: Partial<Input> = {}): Input {
  return {
    base: BASE,
    environment: "dev",
    app: "shop",
    credential: "token",
    oidc: false,
    token: "tok-1",
    viewer: { enabled: true, origin: "https://view.example.test" },
    scriptSrc: "https://cdn.example.test/attach.js",
    ...overrides,
  };
}

const field = (blocks: Blocks, name: string): string | undefined =>
  [...blocks.extension.connection, ...blocks.extension.profile].find((entry) => entry.field === name)?.value;

function server(blocks: Blocks): { url: string; headers?: Record<string, string> } {
  return (JSON.parse(blocks.mcpJson) as { mcpServers: { bluepencil: { url: string; headers?: Record<string, string> } } })
    .mcpServers.bluepencil;
}

/** Runs the word through a real POSIX shell. */
const shellWords = (command: string, prelude = "", env: Record<string, string> = {}): string[] =>
  execFileSync("bash", ["-c", `${prelude}printf '%s\\0' ${command}`], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
    .split("\0")
    .slice(0, -1);

describe("baseFromAdminUrl", () => {
  it("strips the admin segment, the trailing slash, query and hash", () => {
    expect(bp.baseFromAdminUrl(`${BASE}/admin/`)).toBe(BASE);
    expect(bp.baseFromAdminUrl(`${BASE}/admin?lang=de#x`)).toBe(BASE);
    expect(bp.baseFromAdminUrl("http://127.0.0.1:8787/admin")).toBe("http://127.0.0.1:8787");
  });
});

describe("token handling", () => {
  it("puts a minted token only into the extension and MCP blocks", () => {
    const blocks = bp.blocks(input());
    expect(field(blocks, "token")).toBe("tok-1");
    expect(blocks.mcpCli).toContain("Authorization: Bearer tok-1");
    expect(server(blocks).headers).toEqual({ Authorization: "Bearer tok-1" });
    for (const block of [blocks.scriptTag, blocks.initJs, blocks.cli, blocks.registry, blocks.registryExport]) {
      expect(block).not.toContain("tok-1");
    }
    expect(`${blocks.viewerUrl}${blocks.bookmarkletUrl}`).not.toContain("tok-1");
  });

  it("uses placeholders and the variable without a token", () => {
    const blocks = bp.blocks(input({ token: null }));
    expect(JSON.stringify(blocks)).not.toContain("tok-1");
    expect(field(blocks, "token")).toBe("<TOKEN>");
    expect(blocks.mcpCli).toContain("Authorization: Bearer <TOKEN>");
    expect(server(blocks).headers).toEqual({ Authorization: "Bearer ${BLUEPENCIL_TOKEN}" });
    expect(blocks.cli).toContain('"Authorization: Bearer $BLUEPENCIL_TOKEN"');
  });

  it("uses the shared-secret header with a placeholder and ignores a token", () => {
    const blocks = bp.blocks(input({ credential: "secret" }));
    expect(JSON.stringify(blocks)).not.toContain("tok-1");
    expect(field(blocks, "auth")).toBe("secret");
    expect(field(blocks, "token")).toBe("<SHARED_SECRET>");
    expect(blocks.mcpCli).toContain("x-bluepencil-auth: <SHARED_SECRET>");
    expect(server(blocks).headers).toEqual({ "x-bluepencil-auth": "<SHARED_SECRET>" });
    expect(blocks.initJs).toContain("x-bluepencil-auth");
    expect(blocks.cli).toContain("x-bluepencil-auth: <SHARED_SECRET>");
  });

  it("sends no header without a credential", () => {
    const blocks = bp.blocks(input({ credential: "none", token: null }));
    expect(field(blocks, "token")).toBeUndefined();
    expect(blocks.mcpCli).not.toContain("--header");
    expect(server(blocks).headers).toBeUndefined();
    expect(blocks.initJs).not.toContain("headers");
    expect(blocks.cli).not.toContain("-H");
    expect(blocks.registry).not.toContain("auth");
    expect(blocks.registryExport).toBe("");
  });
});

describe("blocks", () => {
  it("names options page elements in the extension block", () => {
    const blocks = bp.blocks(input());
    expect(blocks.extension).toEqual({
      connection: [
        { field: "endpoint", value: BASE },
        { field: "auth", value: "token" },
        { field: "token", value: "tok-1" },
      ],
      profile: [
        { field: "appName", value: "shop" },
        { field: "environment", value: "dev" },
      ],
    });
  });

  it("targets the MCP route and the bundle route", () => {
    const blocks = bp.blocks(input());
    expect(blocks.mcpCli).toContain(`claude mcp add --transport http bluepencil '${BASE}/mcp'`);
    expect(server(blocks).url).toBe(`${BASE}/mcp`);
    expect(blocks.cli).toContain(`'${BASE}/bundle'`);
    expect(blocks.cli).toContain("bluepencil inspect bluepencil-bundle.json");
  });

  it.each([
    ["https://hub.example.test/bluepencil", "token"],
    ["http://127.0.0.1:8787/bluepencil", "secret"],
  ] as const)("builds a registry the federator accepts for %s", async (base, credential) => {
    const blocks = bp.blocks(input({ base, credential }));
    const name = credential === "token" ? "BLUEPENCIL_TOKEN" : "BLUEPENCIL_AUTH_SECRET";
    expect(blocks.registryExport).toMatch(new RegExp(`^export ${name}='<[A-Z_]+>'$`));
    const result = await validateRegistry(JSON.parse(blocks.registry), {
      env: { [name]: "value" },
      allowInsecure: base.startsWith("http://"),
    });
    expect(result).toMatchObject({ ok: true });
  });

  it("derives a legal registry id from any app name", async () => {
    for (const app of ["My Shop!", "self", "all", "", "---", "x".repeat(100)]) {
      const result = await validateRegistry(JSON.parse(bp.blocks(input({ app })).registry), {
        env: { BLUEPENCIL_TOKEN: "value" },
      });
      expect(result, app).toMatchObject({ ok: true });
    }
  });

  it("writes a script tag the loader accepts without issues", () => {
    const host = document.createElement("div");
    host.innerHTML = bp.blocks(input()).scriptTag;
    const script = host.querySelector("script") as HTMLScriptElement;
    expect(script.getAttribute("src")).toBe("https://cdn.example.test/attach.js");
    const options = parseLoaderOptions(collectDataAttributes(script));
    expect(options.issues).toBeUndefined();
    expect(options.attributes).toEqual({ endpoint: BASE, environment: "dev", app: "shop" });
  });

  it("writes an init() call with a placeholder token function", () => {
    const { initJs } = bp.blocks(input());
    expect(initJs).toContain("createHttpAdapter");
    expect(initJs).toContain(JSON.stringify(BASE));
    expect(initJs).toContain("Bearer ${getToken()}");
  });

  it("escapes a hostile app name for shell, HTML and JavaScript", () => {
    const app = `a'"<x>$(id)`;
    expect(shellWords(bp.sh(app))).toEqual([app]);
    const hostile = `${BASE}/${app}`;
    expect(shellWords(bp.sh(hostile))).toEqual([hostile]);
    const blocks = bp.blocks(input({ app }));
    expect(blocks.scriptTag).not.toContain("<x>");
    const host = document.createElement("div");
    host.innerHTML = blocks.scriptTag;
    expect(host.querySelector("script")?.getAttribute("data-app")).toBe(app);
    expect(bp.attr(app)).toBe("a&#39;&quot;&lt;x&gt;$(id)");
    expect(blocks.initJs).not.toContain("<x>");
    expect((JSON.parse(blocks.registry) as { instances: { app: string }[] }).instances[0]?.app).toBe(app);
  });
});

describe("connection block (FR-6.39)", () => {
  it("is accepted by the extension with a minted token", () => {
    const result = parseConnectionBlock(bp.blocks(input({ deviceName: "caro-laptop" })).connection);
    expect(result).toEqual({
      ok: true,
      block: {
        endpoint: BASE,
        environment: "dev",
        auth: "token",
        token: "tok-1",
        deviceName: "caro-laptop",
        apps: [],
      },
      ignored: [],
      needsCredential: false,
    });
  });

  it.each([
    ["token", "<TOKEN>", true],
    ["secret", "<SHARED_SECRET>", true],
    ["none", undefined, false],
  ] as const)("carries no credential for %s without the one-time panel", (credential, token, needsCredential) => {
    const { connection } = bp.blocks(input({ credential, token: null, deviceName: "left-over" }));
    expect(connection).not.toContain("left-over");
    expect((JSON.parse(connection) as { token?: string }).token).toBe(token);
    expect(parseConnectionBlock(connection)).toMatchObject({ ok: true, ignored: [], needsCredential });
  });

  it("stays importable with an odd device name", () => {
    const { connection } = bp.blocks(input({ deviceName: "caro\u0007 \"laptop\"" }));
    expect(parseConnectionBlock(connection)).toMatchObject({ ok: true, block: { deviceName: 'caro "laptop"' } });
  });
});

describe("hub apps in the connection block (FR-6.40)", () => {
  const apps = [
    { id: "a-1", name: "shop", origins: ["http://localhost:3000", "https://shop.example.test"] },
    { id: "a-2", name: "admin", origins: [] },
  ];

  it("carries every app and still parses", () => {
    const { connection, notes } = bp.blocks(input({ apps }));
    expect(parseConnectionBlock(connection)).toMatchObject({ ok: true, ignored: [], block: { apps } });
    expect(notes).not.toContain("connectNoteExtensionTooLarge");
  });

  it("stays importable with control characters in a hub app name", () => {
    const { connection } = bp.blocks(input({ apps: [{ id: "a-1", name: "sh\u0007op", origins: [] }] }));
    expect(parseConnectionBlock(connection)).toMatchObject({ ok: true, block: { apps: [{ name: "shop" }] } });
  });

  it("keeps the apps out of every other block", () => {
    const blocks = bp.blocks(input({ apps }));
    for (const block of [blocks.scriptTag, blocks.initJs, blocks.registry]) {
      expect(block).not.toContain("shop.example.test");
    }
  });

  it("warns when the block is larger than the extension accepts (S5)", () => {
    const large = Array.from({ length: 50 }, (_, app) => ({
      id: `a-${app}`,
      name: `app ${app}`,
      origins: Array.from({ length: 20 }, (_unused, n) => `https://${"a".repeat(100)}-${app}-${n}.example.test`),
    }));
    const { connection, notes } = bp.blocks(input({ apps: large }));
    expect(parseConnectionBlock(connection)).toMatchObject({ ok: false });
    expect(notes).toContain("connectNoteExtensionTooLarge");
  });
});

describe("hostile values", () => {
  const app = `a'"<x>$(id)</script>\`id\`\\`;
  const base = `${BASE}/a'"$(id);\`id\` &|`;
  const token = `t'"$(id);\`id\` \\ &|`;

  it("can be inlined into a script element", () => {
    expect(CONNECT_SCRIPT).not.toMatch(/<\/script/i);
  });

  it("passes mcpCli to the shell as the intended argv", () => {
    expect(shellWords(bp.blocks(input({ base, token })).mcpCli)).toEqual([
      "claude",
      "mcp",
      "add",
      "--transport",
      "http",
      "bluepencil",
      `${base}/mcp`,
      "--header",
      `Authorization: Bearer ${token}`,
    ]);
  });

  it("passes both cli commands to the shell as the intended argv", () => {
    const stub = `bluepencil() { printf '%s\\0' bluepencil "$@"; }; `;
    expect(shellWords(bp.blocks(input({ base, token })).cli, stub, { BLUEPENCIL_TOKEN: token })).toEqual([
      "curl",
      "-fsS",
      "-H",
      `Authorization: Bearer ${token}`,
      "-o",
      "bluepencil-bundle.json",
      `${base}/bundle`,
      "bluepencil",
      "inspect",
      "bluepencil-bundle.json",
    ]);
  });

  it("writes syntactically valid init() code whose literals round-trip", () => {
    const { initJs } = bp.blocks(input({ base, app }));
    let options: unknown;
    let endpoint: unknown;
    new Function("init", "createHttpAdapter", "getToken", initJs.replace(/^import .*$/gm, ""))(
      (value: unknown) => (options = value),
      (value: { endpoint: string }) => (endpoint = value.endpoint),
      () => "unused",
    );
    expect(options).toMatchObject({ environment: "dev", app: { name: app } });
    expect(endpoint).toBe(base);
  });
});

describe("notes", () => {
  it("states the caveats of the script tag and the registry", () => {
    const { notes } = bp.blocks(input());
    expect(notes).toEqual(
      expect.arrayContaining(["connectNoteScriptAuth", "connectNoteScriptCors", "connectNoteRegistryInsecure", "connectNoteRegistryMode"]),
    );
    expect(notes).not.toContain("connectNoteExtensionOidc");
    expect(bp.blocks(input({ credential: "none" })).notes).not.toContain("connectNoteScriptAuth");
  });

  it("warns that the registry app must match the hub's --app", () => {
    expect(bp.blocks(input()).notes).toContain("connectNoteRegistryApp");
    expect(bp.blocks(input({ app: "" })).notes).not.toContain("connectNoteRegistryApp");
  });

  it("says the extension cannot log in on an OIDC-only hub", () => {
    expect(bp.blocks(input({ oidc: true, credential: "none" })).notes).toContain("connectNoteExtensionOidc");
  });

  it("links the viewer and its bookmarklet on the viewer origin", () => {
    const blocks = bp.blocks(input());
    expect(blocks.viewerUrl).toBe("https://view.example.test/bluepencil/viewer");
    expect(blocks.bookmarkletUrl).toBe("https://view.example.test/bluepencil/viewer/bookmarklet.txt");
    expect(blocks.notes).toContain("connectNoteBookmarkletSession");
  });

  it.each([
    [{ enabled: false, origin: null }, "connectNoteViewerDisabled"],
    [{ enabled: true, origin: null }, "connectNoteViewerNoOrigin"],
  ])("names why the viewer links are missing (%o)", (viewer, note) => {
    const blocks = bp.blocks(input({ viewer }));
    expect(blocks.viewerUrl).toBeNull();
    expect(blocks.bookmarkletUrl).toBeNull();
    expect(blocks.notes).toContain(note);
    expect(blocks.notes).not.toContain("connectNoteBookmarkletSession");
  });
});
