/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * Profile resolution — which page address gets which hub and credential (FR-6.37, FR-6.38).
 *
 * A wrong answer here sends one app's notes and token to another app's hub, so every ambiguous or
 * damaged input is expected to end in local mode, never in "the next best" connection.
 */
import { describe, expect, it } from "vitest";
import {
  appListConnections,
  assignOrigin,
  changeEndpoint,
  CONFIG_KEY,
  configFrom,
  deleteConnection,
  endpointKey,
  migrateSettings,
  normalizeConfig,
  parseSiteOrigin,
  referencedConnections,
  resolveOrigin,
  settingsFor,
  switchOff,
  switchOn,
  wakeConnection,
  wakeReferenced,
  type ExtensionConfig,
  type HubConnection,
  type Profile,
} from "../../extension/src/profiles.js";
import { DEFAULT_SETTINGS, normalizeSettings } from "../../extension/src/settings.js";

const SITE = "https://shop.test";
const V1_KEY = "bluepencil:settings";

function connection(id: string, over: Partial<HubConnection> = {}): HubConnection {
  return {
    id,
    endpoint: `https://${id}.hub.test/api`,
    auth: "token",
    token: `tok-${id}`,
    tokenExpiresAt: "",
    deviceName: "",
    allowInsecureEndpoint: false,
    hubOrigins: "apply",
    dormant: false,
    ...over,
  };
}

function profile(id: string, over: Partial<Profile> = {}): Profile {
  return {
    id,
    appName: `app ${id}`,
    connectionId: null,
    environment: "dev",
    sessionLabel: "",
    sessionStrategy: "given",
    source: "local",
    origins: [],
    ...over,
  };
}

function config(over: Partial<ExtensionConfig> = {}): ExtensionConfig {
  return {
    version: 2,
    global: { language: "auto", identity: "prompt", localStore: "chromeStorage", mountAlongsideHost: false },
    connections: [connection("a"), connection("b")],
    profiles: [],
    catchAllProfileId: null,
    offOrigins: [],
    ...over,
  };
}

const on = (origin = SITE) => [{ origin, state: "on" as const }];
const catchAll = profile("rest", { connectionId: "b" });

/** Deep-freezes, so a function that edits its input throws instead of passing unnoticed. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

describe("resolveOrigin", () => {
  it("1: gives an unknown page address the catch-all only when that has no hub", () => {
    const local = config({ profiles: [profile("rest")], catchAllProfileId: "rest" });
    expect(resolveOrigin(local, null)).toMatchObject({ kind: "profile", via: "catch-all", connection: null });

    const hub = config({ profiles: [catchAll], catchAllProfileId: "rest" });
    expect(resolveOrigin(hub, null)).toEqual({ kind: "local", reason: "unknown" });
    expect(resolveOrigin(config(), null)).toEqual({ kind: "local", reason: "unknown" });
  });

  it("treats an address without a web origin like null", () => {
    const hub = config({ profiles: [catchAll], catchAllProfileId: "rest" });
    for (const origin of ["", "null", "file:///tmp/a.html", "not an origin"]) {
      expect(resolveOrigin(hub, origin)).toEqual({ kind: "local", reason: "unknown" });
    }
  });

  it("2: keeps a switched-off site local, whatever claims it", () => {
    const off = config({
      profiles: [profile("p", { connectionId: "a", origins: on() }), catchAll],
      catchAllProfileId: "rest",
      offOrigins: [SITE],
    });
    expect(resolveOrigin(off, SITE)).toEqual({ kind: "local", reason: "disabled" });
    // Another spelling of the same site is still switched off.
    expect(resolveOrigin(off, "HTTPS://Shop.Test:443/")).toEqual({ kind: "local", reason: "disabled" });
  });

  it("3: picks the one local profile, also over a hub profile", () => {
    const both = config({
      profiles: [
        profile("h", { source: "hub", connectionId: "b", origins: on() }),
        profile("l", { connectionId: "a", origins: on() }),
      ],
    });
    expect(resolveOrigin(both, SITE)).toMatchObject({
      kind: "profile", via: "local", profile: { id: "l" }, connection: { id: "a", token: "tok-a" },
    });
  });

  it("4: picks the one hub profile", () => {
    const hub = config({ profiles: [profile("h", { source: "hub", connectionId: "a", origins: on() })] });
    expect(resolveOrigin(hub, SITE)).toMatchObject({ kind: "profile", via: "hub", connection: { id: "a" } });
  });

  it.each(["local", "hub"] as const)("3/4: is a conflict for two %s profiles, even with a catch-all", (source) => {
    const two = config({
      profiles: [
        profile("x", { source, connectionId: "a", origins: on() }),
        profile("y", { source, connectionId: "b", origins: on() }),
        catchAll,
      ],
      catchAllProfileId: "rest",
    });
    expect(resolveOrigin(two, SITE)).toEqual({ kind: "local", reason: "conflict" });
  });

  it.each(["pending", "declined"] as const)("5: does not match a %s entry and uses the catch-all", (state) => {
    const waiting = config({
      profiles: [profile("h", { source: "hub", connectionId: "a", origins: [{ origin: SITE, state }] }), catchAll],
      catchAllProfileId: "rest",
    });
    expect(resolveOrigin(waiting, SITE)).toMatchObject({
      kind: "profile", via: "catch-all", connection: { id: "b" },
    });
  });

  it("6: is unknown without a match and without a catch-all", () => {
    expect(resolveOrigin(config({ profiles: [catchAll] }), SITE)).toEqual({ kind: "local", reason: "unknown" });
  });

  it("never replaces a missing connection, neither by another one nor by the catch-all", () => {
    const dangling = config({
      profiles: [profile("p", { connectionId: "gone", origins: on() }), catchAll],
      catchAllProfileId: "rest",
    });
    expect(resolveOrigin(dangling, SITE)).toEqual({ kind: "local", reason: "unknown" });
  });

  it("does not guess between two connections with the same id", () => {
    const twins = config({
      connections: [connection("a"), connection("a", { endpoint: "https://other.test", token: "tok-x" })],
      profiles: [profile("p", { connectionId: "a", origins: on() })],
    });
    expect(resolveOrigin(twins, SITE)).toEqual({ kind: "local", reason: "unknown" });
  });

  it("ignores a hub profile named as the catch-all", () => {
    const hub = config({
      profiles: [profile("h", { source: "hub", connectionId: "a" })],
      catchAllProfileId: "h",
    });
    expect(resolveOrigin(hub, SITE)).toEqual({ kind: "local", reason: "unknown" });
  });

  it("matches scheme, host and port exactly (AC8)", () => {
    const one = config({ profiles: [profile("p", { connectionId: "a", origins: on("http://a.test:3000") })] });
    expect(resolveOrigin(one, "http://a.test:3000")).toMatchObject({ kind: "profile" });
    for (const other of ["http://a.test:4000", "https://a.test:3000", "http://x.a.test:3000", "http://a.test"]) {
      expect(resolveOrigin(one, other)).toEqual({ kind: "local", reason: "unknown" });
    }
  });
});

describe("migrateSettings", () => {
  const v1 = {
    environment: "prod", appName: "Shop", sessionLabel: "round 1", sessionStrategy: "route",
    language: "de", identity: "anonymous", mountAlongsideHost: true,
    store: "http", endpoint: "http://hub.test/api/", auth: "token", token: "tok-1",
    tokenExpiresAt: "2026-10-01T12:00:00.000Z", deviceName: "laptop", allowInsecureEndpoint: true,
  };

  it("turns a hub into one connection used by the catch-all", () => {
    expect(migrateSettings(normalizeSettings(v1))).toEqual({
      version: 2,
      global: { language: "de", identity: "anonymous", localStore: "chromeStorage", mountAlongsideHost: true },
      connections: [{
        id: "conn-v1", endpoint: "http://hub.test/api/", auth: "token", token: "tok-1",
        tokenExpiresAt: "2026-10-01T12:00:00.000Z", deviceName: "laptop", allowInsecureEndpoint: true,
        hubOrigins: "apply", dormant: false,
      }],
      profiles: [{
        id: "profile-v1", appName: "Shop", connectionId: "conn-v1", environment: "live",
        sessionLabel: "round 1", sessionStrategy: "route", source: "local", origins: [],
      }],
      catchAllProfileId: "profile-v1",
      offOrigins: [],
    });
  });

  it("keeps the old behaviour on every web page (AC10)", () => {
    const settings = normalizeSettings(v1);
    const migrated = migrateSettings(settings);
    expect(settingsFor(migrated, resolveOrigin(migrated, SITE))).toEqual(settings);
  });

  it.each(["chromeStorage", "localStorage", "memory"] as const)("keeps the local store %s", (store) => {
    const migrated = migrateSettings({ ...DEFAULT_SETTINGS, store });
    expect(migrated.global.localStore).toBe(store);
    expect(migrated.connections).toEqual([]);
    expect(migrated.profiles).toMatchObject([{ id: "profile-v1", connectionId: null }]);
    expect(migrated.catchAllProfileId).toBe("profile-v1");
  });

  it("keeps a deselected hub as a dormant connection nobody references", () => {
    const migrated = migrateSettings(normalizeSettings({ ...v1, store: "memory" }));
    expect(migrated.connections).toMatchObject([{ id: "conn-v1", token: "tok-1", dormant: true }]);
    expect(migrated.profiles[0]?.connectionId).toBeNull();
    expect(resolveOrigin(migrated, SITE)).toMatchObject({ kind: "profile", connection: null });
    expect(appListConnections(migrated)).toEqual([]);
  });

  it.each(["", "  "])("treats http without an endpoint (%j) as local", (endpoint) => {
    const migrated = migrateSettings({ ...DEFAULT_SETTINGS, store: "http", endpoint });
    expect(migrated.global.localStore).toBe("chromeStorage");
    expect(migrated.connections).toEqual([]);
    expect(migrated.profiles[0]?.connectionId).toBeNull();
  });

  it("is repeatable and survives being stored and read (AC10)", () => {
    for (const store of ["http", "chromeStorage"]) {
      const first = configFrom({ [V1_KEY]: { ...v1, store } });
      expect(configFrom({ [V1_KEY]: { ...v1, store } })).toEqual(first);
      expect(configFrom({ [CONFIG_KEY]: JSON.parse(JSON.stringify(first)) as unknown })).toEqual(first);
    }
  });
});

describe("configFrom", () => {
  const hub = { store: "http", endpoint: "https://old.hub.test", auth: "token", token: "tok-old" };

  it("is empty for a new installation", () => {
    expect(configFrom({})).toEqual(config({ connections: [] }));
  });

  it("ignores v1 once v2 exists", () => {
    const stored = config({ connections: [connection("a")] });
    expect(configFrom({ [CONFIG_KEY]: stored, [V1_KEY]: hub })).toEqual(stored);
  });

  it.each(["garbage", null, 7, [], {}, { version: 3 }])("does not revive the old hub for a broken v2 value %j", (value) => {
    const read = configFrom({ [CONFIG_KEY]: value, [V1_KEY]: hub });
    expect(read.connections).toEqual([]);
    expect(resolveOrigin(read, SITE)).toEqual({ kind: "local", reason: "unknown" });
  });
});

describe("normalizeConfig", () => {
  const read = (over: Record<string, unknown>) => normalizeConfig({ ...config(), ...over });

  it("drops an origin that is not one and canonicalises the rest", () => {
    const origins = [
      { origin: "HTTPS://Shop.Test:443/", state: "on" },
      ...["", "null", "https://a.test/path", "https://u:p@a.test", "file:///x", "*", 5, null].map((origin) => ({ origin, state: "on" })),
      "https://b.test",
    ];
    const result = read({ profiles: [{ ...profile("p"), origins }], offOrigins: ["HTTP://Off.test/", "nope", null, "http://off.test"] });
    expect(result.profiles[0]?.origins).toEqual(on());
    expect(result.offOrigins).toEqual(["http://off.test"]);
  });

  it("reads an unknown state as pending", () => {
    const origins = [{ origin: SITE, state: "ON" }, { origin: "https://b.test" }];
    expect(read({ profiles: [{ ...profile("p"), origins }] }).profiles[0]?.origins.map((o) => o.state)).toEqual(["pending", "pending"]);
  });

  it("keeps the more restrictive state when one site is stored twice", () => {
    for (const states of [["on", "declined"], ["declined", "on"]]) {
      const origins = [{ origin: SITE, state: states[0] }, { origin: `${SITE}/`, state: states[1] }];
      expect(read({ profiles: [{ ...profile("p"), origins }] }).profiles[0]?.origins).toEqual([{ origin: SITE, state: "declined" }]);
    }
  });

  it("accepts only an existing local profile as the catch-all, also one with a hub", () => {
    const profiles = [catchAll, profile("h", { source: "hub", connectionId: "a" })];
    expect(read({ profiles, catchAllProfileId: "rest" }).catchAllProfileId).toBe("rest");
    for (const id of ["h", "gone", "", 1, undefined]) {
      expect(read({ profiles, catchAllProfileId: id }).catchAllProfileId).toBeNull();
    }
  });

  it("reads an unknown hubOrigins as confirm and dormant only from a literal true", () => {
    const stored = [
      { ...connection("a"), hubOrigins: "always", dormant: "yes" },
      { ...connection("b"), hubOrigins: undefined, dormant: undefined },
      connection("c", { dormant: true }),
    ];
    expect(read({ connections: stored }).connections.map((c) => [c.hubOrigins, c.dormant])).toEqual([
      ["confirm", false], ["confirm", false], ["apply", true],
    ]);
  });

  it("never gives an unknown source the rank of a local profile", () => {
    const result = read({ profiles: [{ ...profile("p", { connectionId: "a" }), source: "LOCAL" }], catchAllProfileId: "p" });
    expect(result.profiles[0]?.source).toBe("hub");
    expect(result.catchAllProfileId).toBeNull();
  });

  it("drops what has no usable id or endpoint and checks the other fields", () => {
    const result = read({
      connections: [null, { ...connection("a"), id: "" }, { ...connection("b"), endpoint: " " }, { ...connection("c"), auth: "basic", token: 5, allowInsecureEndpoint: "true" }],
      profiles: ["x", { ...profile("p"), id: 3 }, { id: "q", connectionId: "b", environment: "prod" }],
      global: { language: "fr", identity: "page", localStore: "http", mountAlongsideHost: "true" },
    });
    expect(result.connections).toEqual([connection("c", { auth: "none", token: "" })]);
    expect(result.profiles).toMatchObject([{ id: "q", appName: "", environment: "live", source: "hub", origins: [] }]);
    expect(result.global).toEqual(config().global);
  });

  it("keeps the override and hub id of a hub profile", () => {
    const hub = profile("h", { source: "hub", connectionId: "a", appNameOverride: "Mine", hubAppId: "app-1" });
    expect(read({ profiles: [hub] }).profiles).toEqual([hub]);
  });
});

describe("settingsFor", () => {
  it("projects the hub and credential of the resolved profile", () => {
    const one = config({ profiles: [profile("p", { connectionId: "a", environment: "staging", origins: on() })] });
    expect(settingsFor(one, resolveOrigin(one, SITE))).toEqual({
      ...DEFAULT_SETTINGS, store: "http", appName: "app p", environment: "staging",
      endpoint: "https://a.hub.test/api", auth: "token", token: "tok-a",
    });
  });

  it("carries no endpoint or credential without a connection", () => {
    const base = config({
      global: { language: "de", identity: "anonymous", localStore: "memory", mountAlongsideHost: true },
      profiles: [profile("p", { origins: on(), sessionLabel: "r1" })],
    });
    const shared = { ...DEFAULT_SETTINGS, language: "de", identity: "anonymous", store: "memory", mountAlongsideHost: true };
    expect(settingsFor(base, resolveOrigin(base, SITE))).toEqual({ ...shared, appName: "app p", sessionLabel: "r1" });
    for (const reason of ["unknown", "disabled", "conflict"] as const) {
      expect(settingsFor(base, { kind: "local", reason })).toEqual(shared);
    }
  });

  it("prefers the local name of a hub profile only", () => {
    for (const [source, name] of [["hub", "Mine"], ["local", "app p"]] as const) {
      const named = config({ profiles: [profile("p", { source, origins: on(), appNameOverride: "Mine" })] });
      expect(settingsFor(named, resolveOrigin(named, SITE)).appName).toBe(name);
    }
  });
});

describe("endpointKey and parseSiteOrigin", () => {
  it("compares endpoints as origin plus path without trailing slash", () => {
    expect(endpointKey(" HTTPS://Hub.Test:443/api/ ")).toBe("https://hub.test/api");
    expect(endpointKey("https://hub.test/")).toBe("https://hub.test");
    expect(endpointKey("https://hub.test/API")).not.toBe(endpointKey("https://hub.test/api"));
    for (const bad of ["", "hub.test", "file:///x", "https://u:p@hub.test"]) expect(endpointKey(bad)).toBeNull();
  });

  it("refuses a missing or unassigned site origin", () => {
    expect(parseSiteOrigin("HTTPS://Shop.Test:443/")).toBe(SITE);
    for (const bad of [undefined, null, "", "null", "https://a.test/x", 1]) expect(parseSiteOrigin(bad)).toBeNull();
  });
});

describe("editing", () => {
  it("stores two spellings of a site once (RF4)", () => {
    let edited = frozen(config({ profiles: [profile("p")] }));
    edited = frozen(assignOrigin(edited, "HTTPS://Shop.Test:443/", "p"));
    edited = assignOrigin(edited, SITE, "p");
    expect(edited.profiles[0]?.origins).toEqual(on());
  });

  it("declines the site in every other profile that lists it and switches it on", () => {
    const before = frozen(config({
      profiles: [
        profile("p", { origins: [{ origin: SITE, state: "declined" }] }),
        profile("x", { origins: [...on(), ...on("https://keep.test")] }),
        profile("y", { source: "hub", origins: [{ origin: SITE, state: "pending" }] }),
        profile("z"),
      ],
      offOrigins: [SITE, "https://off.test"],
    }));
    const after = assignOrigin(before, SITE, "p");
    expect(after.profiles.map((p) => p.origins)).toEqual([
      on(), [{ origin: SITE, state: "declined" }, ...on("https://keep.test")], [{ origin: SITE, state: "declined" }], [],
    ]);
    expect(after.offOrigins).toEqual(["https://off.test"]);
    expect(resolveOrigin(after, SITE)).toMatchObject({ profile: { id: "p" } });
  });

  it("changes nothing for an unusable origin or an unknown profile", () => {
    const before = config({ profiles: [profile("p", { origins: on() })], offOrigins: [SITE] });
    expect(assignOrigin(before, SITE, "gone")).toEqual(before);
    expect(assignOrigin(before, "https://a.test/path", "p")).toEqual(before);
    expect(switchOff(before, "nope")).toEqual(before);
    expect(switchOn(before, "nope")).toEqual(before);
  });

  it("switches a site off and on again, once", () => {
    const before = frozen(config({ profiles: [profile("p", { origins: on() })] }));
    const off = frozen(switchOff(switchOff(before, `${SITE}/`), SITE));
    expect(off.offOrigins).toEqual([SITE]);
    expect(resolveOrigin(off, SITE)).toEqual({ kind: "local", reason: "disabled" });
    expect(switchOn(off, "HTTPS://shop.test")).toEqual(before);
  });

  it("deletes only a connection no profile references", () => {
    const before = frozen(config({ profiles: [profile("p", { connectionId: "a" })] }));
    expect(deleteConnection(before, "a")).toBeNull();
    expect(deleteConnection(before, "b")?.connections.map((c) => c.id)).toEqual(["a"]);
  });

  it("sends the hub profiles of a moved connection back to pending", () => {
    const states = [...on(), { origin: "https://no.test", state: "declined" as const }];
    const before = frozen(config({
      profiles: [
        profile("h", { source: "hub", connectionId: "a", origins: states }),
        profile("other", { source: "hub", connectionId: "b", origins: on("https://b.test") }),
        profile("l", { connectionId: "a", origins: on("https://l.test") }),
      ],
    }));
    const after = changeEndpoint(before, "a", "https://new.hub.test");
    expect(after?.connections[0]).toEqual(connection("a", { endpoint: "https://new.hub.test", token: "" }));
    expect(after?.profiles.map((p) => p.origins.map((o) => o.state))).toEqual([["pending", "declined"], ["on"], ["on"]]);
    // The same hub in another spelling is not a move.
    expect(changeEndpoint(before, "a", "https://A.hub.test/api/")?.profiles).toEqual(before.profiles);
  });

  it("drops the credential and the cleartext opt-in when the origin moves", () => {
    const before = frozen(config({
      connections: [connection("a", { allowInsecureEndpoint: true, tokenExpiresAt: "2027-01-01T00:00:00Z" })],
    }));
    for (const endpoint of ["https://new.hub.test/api", "http://a.hub.test/api", "https://a.hub.test:8443/api"]) {
      expect(changeEndpoint(before, "a", endpoint)?.connections[0]).toMatchObject({
        endpoint,
        token: "",
        tokenExpiresAt: "",
        allowInsecureEndpoint: false,
      });
    }
    // Another path or spelling on the same origin reaches the same host.
    for (const endpoint of ["https://a.hub.test/v2", "HTTPS://A.hub.test:443/api/"]) {
      expect(changeEndpoint(before, "a", endpoint)?.connections[0]).toEqual({ ...before.connections[0], endpoint });
    }
  });

  it("refuses an unknown connection", () => {
    expect(changeEndpoint(config(), "nope", "https://new.hub.test")).toBeNull();
  });

  it("refuses an endpoint another connection has, or that is none", () => {
    expect(changeEndpoint(config(), "a", "HTTPS://b.hub.test/api/")).toBeNull();
    expect(changeEndpoint(config(), "a", "nonsense")).toBeNull();
  });
});

describe("dormant connections", () => {
  const sleeping = connection("a", { dormant: true });

  it("are left out of the app list until a profile references them (AC21, AC22)", () => {
    const idle = config({ connections: [sleeping, connection("b")] });
    expect(appListConnections(idle).map((c) => c.id)).toEqual(["b"]);
    const used = { ...idle, profiles: [profile("p", { connectionId: "a" })] };
    expect(appListConnections(used).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("are woken by id or by reference, leaving the others alone", () => {
    const before = frozen(config({
      connections: [sleeping, connection("b", { dormant: true })],
      profiles: [profile("p", { connectionId: "a" })],
    }));
    expect(wakeConnection(before, "b").connections.map((c) => c.dormant)).toEqual([true, false]);
    expect(wakeReferenced(before).connections.map((c) => c.dormant)).toEqual([false, true]);
    expect(wakeConnection(before, "gone")).toEqual(before);
  });
});

describe("referencedConnections", () => {
  const connection = (id: string, dormant = false) => ({ id, endpoint: `https://${id}.example/api`, dormant });
  const profile = (id: string, connectionId: string | null) => ({ id, connectionId, source: "local", origins: [] });

  it("names each connection some profile uses once, and no other", () => {
    const config = normalizeConfig({
      version: 2,
      connections: [connection("a"), connection("b", true), connection("idle"), connection("asleep", true)],
      profiles: [profile("1", "a"), profile("2", "a"), profile("3", "b"), profile("4", null), profile("5", "gone")],
    });
    expect(referencedConnections(config).map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  it("leaves out an id that two connections share: it names nothing", () => {
    const config = normalizeConfig({
      version: 2,
      connections: [connection("a"), { ...connection("other"), id: "a" }],
      profiles: [profile("1", "a")],
    });
    expect(referencedConnections(config)).toEqual([]);
  });
});
