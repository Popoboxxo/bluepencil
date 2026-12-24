import { describe, expect, it } from "vitest";
import {
  CONNECTION_BLOCK_LIMIT,
  applyConnectionBlock,
  parseConnectionBlock,
  previewOrigins,
  type ConnectionBlock,
} from "../../extension/src/connection-block";
import { appListConnections, deleteConnection, normalizeConfig, resolveOrigin, type ExtensionConfig } from "../../extension/src/profiles";

const ENDPOINT = "https://hub.test/api";
const FAKE = "fake-value";

const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  bluepencilConnection: 1,
  endpoint: ENDPOINT,
  environment: "dev",
  auth: "token",
  token: FAKE,
  deviceName: "laptop",
  apps: [],
  ...over,
});

const parse = (over: Record<string, unknown> = {}) => parseConnectionBlock(JSON.stringify(raw(over)));

function block(over: Record<string, unknown> = {}): ConnectionBlock {
  const result = parse(over);
  if (!result.ok) throw new Error(result.error);
  return result.block;
}

const app = (id: string, ...origins: string[]) => ({ id, name: `App ${id}`, origins });
const config = (over: Record<string, unknown> = {}): ExtensionConfig => normalizeConfig({ version: 2, ...over });
const connection = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  endpoint: ENDPOINT,
  auth: "secret",
  token: "old-value",
  hubOrigins: "confirm",
  ...over,
});
const apply = (
  base: ExtensionConfig,
  pasted: ConnectionBlock,
  choice: Partial<Parameters<typeof applyConnectionBlock>[2]> = {},
) => applyConnectionBlock(base, pasted, { ticked: [], replaceCredential: false, ...choice });

describe("parseConnectionBlock", () => {
  it("reads a valid block with canonical endpoint and origins", () => {
    const result = parse({ endpoint: "HTTPS://Hub.Test:443/api/", apps: [app("a", "HTTPS://Shop.Test/", "https://shop.test")] });
    expect(result).toMatchObject({
      ok: true,
      ignored: [],
      needsCredential: false,
      block: { endpoint: ENDPOINT, token: FAKE, apps: [{ id: "a", name: "App a", origins: ["https://shop.test"] }] },
    });
  });

  it("refuses text that is too large, not JSON, not an object or of another version", () => {
    const big = JSON.stringify(raw({ extra: "x".repeat(CONNECTION_BLOCK_LIMIT) }));
    const wide = JSON.stringify(raw({ extra: "ä".repeat(CONNECTION_BLOCK_LIMIT / 2) }));
    for (const text of [big, wide, "", "{", "[]", "null", "7"]) expect(parseConnectionBlock(text).ok).toBe(false);
    for (const version of [2, "1", undefined]) expect(parse({ bluepencilConnection: version }).ok).toBe(false);
  });

  it.each([
    "",
    "hub.test/api",
    "ftp://hub.test/",
    "https:hub.test",
    "https://user@hub.test/api",
    "https://user:pw@hub.test/api",
    "https://@hub.test/api",
    "https://hub.test/api?x=1",
    "https://hub.test/api?",
    "https://hub.test/api#f",
    "https://hub.test/api#",
    "https://hub.test\\@evil.test/",
    "https://hub.test/a b",
    "https://hub.test/\napi",
  ])("refuses the endpoint %j", (endpoint) => {
    expect(parse({ endpoint }).ok).toBe(false);
  });

  it.each([
    { endpoint: 1 },
    { environment: "prod" },
    { environment: undefined },
    { auth: "basic" },
    { token: 5 },
    { token: "a\nb" },
    { token: "a€b" },
    { deviceName: 5 },
    { deviceName: "x".repeat(201) },
    { apps: undefined },
    { apps: {} },
    { apps: [null] },
    { apps: [{ id: "", name: "n", origins: [] }] },
    { apps: [{ id: "a", name: "", origins: [] }] },
    { apps: [{ id: "a", name: "n".repeat(201), origins: [] }] },
    { apps: [{ id: "a", name: "n", origins: "https://shop.test" }] },
    { apps: [app("a", "https://shop.test/path")] },
    { apps: [app("a", "https://shop.test"), app("b", "null")] },
    { apps: [app("a"), app("a")] },
    { apps: Array.from({ length: 51 }, (_, i) => app(`a${i}`)) },
    { apps: [app("a", ...Array.from({ length: 21 }, (_, i) => `https://s${i}.test`))] },
  ])("refuses the whole block for %j", (over) => {
    expect(parse(over).ok).toBe(false);
  });

  it("never repeats a pasted value in the error", () => {
    const result = parse({ token: `${FAKE}\n` + "x", endpoint: ENDPOINT });
    expect(result.ok ? "" : result.error).not.toContain(FAKE);
  });

  it("names unknown fields and keeps none of them", () => {
    const result = parse({
      allowInsecureEndpoint: true,
      hubOrigins: "confirm",
      dormant: true,
      apps: [{ ...app("a"), color: "red" }],
    });
    expect(result).toMatchObject({ ok: true, ignored: ["allowInsecureEndpoint", "hubOrigins", "dormant", "apps[0].color"] });
    if (result.ok) expect(Object.keys(result.block)).toEqual(["endpoint", "environment", "auth", "token", "deviceName", "apps"]);
  });

  it.each(["<SHARED_SECRET>", "<TOKEN>", "", undefined])("asks for the credential on token %j", (token) => {
    expect(parse({ token })).toMatchObject({ ok: true, needsCredential: true, block: { token: "" } });
  });

  it("needs no credential and keeps no token without authentication", () => {
    expect(parse({ auth: "none" })).toMatchObject({ ok: true, needsCredential: false, block: { token: "" } });
  });
});

describe("applyConnectionBlock", () => {
  it("adds an awake connection with safe defaults", () => {
    const next = apply(config(), block());
    expect(next.connections).toEqual([
      expect.objectContaining({
        endpoint: ENDPOINT,
        auth: "token",
        token: FAKE,
        deviceName: "laptop",
        hubOrigins: "apply",
        allowInsecureEndpoint: false,
        dormant: false,
      }),
    ]);
    expect(appListConnections(next)).toHaveLength(1);
  });

  it("uses a typed credential for a placeholder", () => {
    const next = apply(config(), block({ token: "<TOKEN>" }), { token: ` ${FAKE} ` });
    expect(next.connections[0]?.token).toBe(FAKE);
  });

  it("wakes an existing connection and keeps its credential and mode", () => {
    const base = config({ connections: [connection({ dormant: true })] });
    const next = apply(base, block());
    expect(next.connections).toEqual([{ ...base.connections[0], dormant: false }]);
    expect(base.connections[0]?.dormant).toBe(true);
  });

  it("replaces the credential only on request and never the endpoint or mode", () => {
    const base = config({ connections: [connection({ endpoint: `${ENDPOINT}/` })] });
    const next = apply(base, block(), { replaceCredential: true });
    expect(next.connections).toEqual([
      expect.objectContaining({ id: "c1", endpoint: `${ENDPOINT}/`, auth: "token", token: FAKE, hubOrigins: "confirm" }),
    ]);
  });

  it("does not wipe a credential with a placeholder", () => {
    const base = config({ connections: [connection()] });
    const next = apply(base, block({ token: "<SHARED_SECRET>", auth: "secret" }), { replaceCredential: true });
    expect(next.connections).toEqual(base.connections);
  });

  it.each(["http://hub.test/api", "https://hub.test:8443/api", "https://evil.test/api", "https://hub.test/other"])(
    "gives the connection of %s no credential of this block",
    (endpoint) => {
      const base = config({ connections: [connection({ endpoint })] });
      const next = apply(base, block(), { replaceCredential: true });
      expect(next.connections[0]).toEqual(base.connections[0]);
      expect(next.connections).toHaveLength(2);
      expect(next.connections[1]?.id).not.toBe("c1");
    },
  );

  it("does not give a new connection an id a profile still refers to", () => {
    const base = config({
      profiles: [{ id: "p", connectionId: "conn-1", source: "local", origins: [{ origin: "https://old.test", state: "on" }] }],
    });
    const next = apply(base, block());
    expect(next.connections[0]?.id).not.toBe("conn-1");
    expect(resolveOrigin(next, "https://old.test")).toEqual({ kind: "local", reason: "unknown" });
  });

  it("never uses the id of a deleted connection again", () => {
    const first = apply(config(), block());
    const id = first.connections[0]?.id ?? "";
    const next = apply(deleteConnection(first, id) ?? first, block({ endpoint: "https://other.test/api" }));
    expect(next.connections).toHaveLength(1);
    expect(next.connections[0]?.id).not.toBe(id);
  });

  it("creates hub profiles with ticked origins on and the others declined", () => {
    const base = config({
      profiles: [{ id: "p", appName: "Mine", source: "local", origins: [{ origin: "https://taken.test", state: "on" }] }],
      catchAllProfileId: "p",
      offOrigins: ["https://off.test"],
    });
    const pasted = block({
      apps: [app("a", "https://on.test", "https://no.test", "https://taken.test", "https://off.test"), app("b", "https://on.test")],
    });
    expect(previewOrigins(base, pasted)).toEqual([
      { appId: "a", origin: "https://on.test", takenBy: null },
      { appId: "a", origin: "https://no.test", takenBy: null },
      { appId: "a", origin: "https://taken.test", takenBy: "Mine" },
      { appId: "a", origin: "https://off.test", takenBy: null },
      { appId: "b", origin: "https://on.test", takenBy: "App a" },
    ]);
    const next = apply(base, pasted, { ticked: ["https://on.test", "https://taken.test"] });
    const id = next.connections[0]?.id;
    expect(next.profiles[1]).toMatchObject({
      id: `hub:${id}:a`,
      appName: "App a",
      connectionId: id,
      environment: "dev",
      source: "hub",
      hubAppId: "a",
      origins: [
        { origin: "https://on.test", state: "on" },
        { origin: "https://no.test", state: "declined" },
        { origin: "https://taken.test", state: "declined" },
        { origin: "https://off.test", state: "declined" },
      ],
    });
    expect(next.profiles[2]?.origins).toEqual([{ origin: "https://on.test", state: "declined" }]);
    expect(next.profiles[0]).toEqual(base.profiles[0]);
    expect(next.catchAllProfileId).toBe("p");
    expect(next.offOrigins).toEqual(["https://off.test"]);
  });

  it("adds nothing when applied twice and keeps local overrides", () => {
    const pasted = block({ apps: [app("a", "https://on.test")] });
    const choice = { ticked: ["https://on.test"] };
    const first = apply(config(), pasted, choice);
    const renamed = { ...first, profiles: first.profiles.map((p) => ({ ...p, appNameOverride: "Local" })) };
    expect(previewOrigins(renamed, pasted)[0]?.takenBy).toBeNull();
    expect(apply(renamed, pasted, choice)).toEqual(renamed);
  });

  it("leaves a profile alone that was moved to another connection", () => {
    const base = config({
      connections: [connection(), connection({ id: "c2", endpoint: "https://other.test" })],
      profiles: [{ id: "hub:c1:a", hubAppId: "a", connectionId: "c2", source: "hub", origins: [] }],
    });
    const next = apply(base, block({ apps: [app("a", "https://on.test")] }), { ticked: ["https://on.test"] });
    expect(next.profiles[0]).toEqual(base.profiles[0]);
    expect(next.profiles[1]).toMatchObject({ connectionId: "c1" });
    expect(next.profiles[1]?.id).not.toBe("hub:c1:a");
  });
});

describe("shared and owned origins", () => {
  const SHARED = "https://shared.test";
  const hubProfile = (id: string, state: string) => ({
    id: `hub:c1:${id}`,
    appName: `App ${id}`,
    connectionId: "c1",
    source: "hub",
    hubAppId: id,
    origins: [{ origin: SHARED, state }],
  });
  const owned = () => config({ connections: [connection()], profiles: [hubProfile("a", "declined"), hubProfile("b", "on")] });

  it.each([
    ["a", "b"],
    ["b", "a"],
  ])("keeps the owner free in a block of %s and %s", (first, second) => {
    const base = owned();
    const pasted = block({ apps: [app(first, SHARED), app(second, SHARED)] });
    const preview = previewOrigins(base, pasted);
    expect(preview.find((entry) => entry.appId === "a")?.takenBy).toBe("App b");
    expect(preview.find((entry) => entry.appId === "b")?.takenBy).toBeNull();
    const next = apply(base, pasted, { ticked: [SHARED] });
    expect(next.profiles.map((profile) => profile.origins[0]?.state)).toEqual(["declined", "on"]);
  });

  it("names the outside owner for every app of the block", () => {
    const base = config({
      profiles: [{ id: "p", appName: "Mine", source: "local", origins: [{ origin: SHARED, state: "on" }] }],
    });
    const preview = previewOrigins(base, block({ apps: [app("a", SHARED), app("b", SHARED)] }));
    expect(preview.map((entry) => entry.takenBy)).toEqual(["Mine", "Mine"]);
  });

  it.each(["declined", "pending"])("does not count a %s origin as owned", (state) => {
    const base = config({ profiles: [{ id: "p", source: "local", origins: [{ origin: SHARED, state }] }] });
    expect(previewOrigins(base, block({ apps: [app("a", SHARED)] }))[0]?.takenBy).toBeNull();
  });
});

describe("credentials and re-paste", () => {
  it.each(["a€b", "a\nb"])("refuses the typed credential %j without repeating it", (token) => {
    const run = () => apply(config(), block({ token: "<TOKEN>" }), { token });
    expect(run).toThrow(/^invalid token$/);
  });

  it("asks nothing of a typed placeholder", () => {
    expect(apply(config(), block(), { token: "<TOKEN>" }).connections[0]?.token).toBe(FAKE);
  });

  it("prefers the typed credential over the pasted one", () => {
    expect(apply(config(), block(), { token: "typed-value" }).connections[0]?.token).toBe("typed-value");
  });

  it("stores the expiry the token carries", () => {
    const token = `x.${btoa(JSON.stringify({ exp: 0 }))}.y`;
    expect(apply(config(), block({ token })).connections[0]?.tokenExpiresAt).toBe("1970-01-01T00:00:00.000Z");
  });

  it("stores no typed credential without authentication", () => {
    const next = apply(config(), block({ auth: "none" }), { token: "typed-value" });
    expect(next.connections[0]).toMatchObject({ auth: "none", token: "" });
  });

  it("removes a credential on request when the hub needs none", () => {
    const base = config({ connections: [connection()] });
    const next = apply(base, block({ auth: "none" }), { token: "typed-value", replaceCredential: true });
    expect(next.connections[0]).toMatchObject({ auth: "none", token: "" });
  });

  it("replaces the device name only with a given one", () => {
    const base = config({ connections: [connection({ deviceName: "desk" })] });
    const name = (deviceName: string) =>
      apply(base, block({ deviceName }), { replaceCredential: true }).connections[0]?.deviceName;
    expect(name("")).toBe("desk");
    expect(name("laptop")).toBe("laptop");
  });

  it("gives the credential only to the entry with the endpoint when two share an id", () => {
    const seed = config({ connections: [connection(), connection({ id: "c2", endpoint: "https://other.test" })] });
    const base = { ...seed, connections: seed.connections.map((entry) => ({ ...entry, id: "c1" })) };
    const next = apply(base, block(), { replaceCredential: true });
    expect(next.connections.map((entry) => entry.token)).toEqual([FAKE, "old-value"]);
  });

  it("does not take over a local profile with the same app id", () => {
    const seed = config({
      connections: [connection()],
      profiles: [{ id: "p", appName: "Mine", connectionId: "c1", source: "local", origins: [] }],
    });
    const base = { ...seed, profiles: seed.profiles.map((profile) => ({ ...profile, hubAppId: "a" })) };
    const next = apply(base, block({ apps: [app("a")] }));
    expect(next.profiles[0]).toEqual(base.profiles[0]);
    expect(next.profiles).toHaveLength(2);
  });

  it("takes the new environment and name and keeps unmentioned origins", () => {
    const first = apply(config(), block({ environment: "staging", apps: [app("a", "https://old.test")] }), {
      ticked: ["https://old.test"],
    });
    expect(first.profiles[0]?.environment).toBe("staging");
    const renamed = { ...app("a", "https://new.test"), name: "Renamed" };
    const next = apply(first, block({ environment: "live", apps: [renamed] }));
    expect(next.profiles[0]).toMatchObject({
      environment: "live",
      appName: "Renamed",
      origins: [
        { origin: "https://old.test", state: "on" },
        { origin: "https://new.test", state: "declined" },
      ],
    });
  });
});

describe("refusals", () => {
  it.each([
    { apps: [app("a", "https://shop.test/marker")] },
    { endpoint: "https://marker@hub.test/api" },
    { endpoint: "https://hub.test/api?marker" },
  ])("does not repeat the pasted value of %j", (over) => {
    const result = parse(over);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).not.toContain("marker");
  });

  it.each([
    { deviceName: "a\u0007b" },
    { apps: [{ id: "a\nb", name: "n", origins: [] }] },
    { apps: [{ id: "a", name: "n\u009fm", origins: [] }] },
  ])("refuses control characters in %j", (over) => {
    expect(parse(over).ok).toBe(false);
  });
});
