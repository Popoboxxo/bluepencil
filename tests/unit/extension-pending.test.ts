/**
 * @vitest-environment node
 *
 * Pending origins and the toolbar badge (FR-6.38): pure decisions, no `chrome`.
 */
import { describe, expect, it } from "vitest";

import { addPending, badgeFor, PENDING_KEY } from "../../extension/src/pending";
import { normalizeConfig, type ExtensionConfig } from "../../extension/src/profiles";

const SITE = "https://app.example";

function config(extra: Record<string, unknown> = {}): ExtensionConfig {
  return normalizeConfig({ version: 2, connections: [], profiles: [], offOrigins: [], ...extra });
}

function profile(id: string, state?: string, appName = id): Record<string, unknown> {
  return {
    id,
    appName,
    connectionId: null,
    source: "local",
    origins: state === undefined ? [] : [{ origin: SITE, state }],
  };
}

describe("addPending", () => {
  it("is kept under its own key", () => {
    expect(PENDING_KEY).toBe("bluepencil:pending-origins");
  });

  it("lists the newest origin first and each one once", () => {
    const list = addPending(addPending([], "https://a.example"), "https://b.example");
    expect(list).toEqual(["https://b.example", "https://a.example"]);
    expect(addPending(list, "https://a.example")).toEqual(["https://a.example", "https://b.example"]);
  });

  it("drops the oldest at the 21st origin and leaves the input alone", () => {
    let list: string[] = [];
    for (let i = 1; i <= 20; i += 1) list = addPending(list, `https://s${i}.example`);
    const before = [...list];
    const next = addPending(list, "https://s21.example");
    expect(next).toHaveLength(20);
    expect(next[0]).toBe("https://s21.example");
    expect(next).not.toContain("https://s1.example");
    expect(list).toEqual(before);
  });
});

describe("badgeFor", () => {
  it.each([
    ["not assigned, using Shop", { profiles: [profile("c", undefined, "Shop")], catchAllProfileId: "c" }],
    ["not assigned, local", {}],
    ["two profiles claim this site", { profiles: [profile("a", "on"), profile("b", "on")] }],
    ["waiting for confirmation", { profiles: [profile("a", "pending")] }],
  ])("says %s", (sentence, extra) => {
    const badge = badgeFor(config(extra), SITE);
    expect(badge?.title).toContain(sentence);
    expect(badge?.text.length).toBeGreaterThan(0);
    expect(badge?.text.length).toBeLessThanOrEqual(4);
  });

  it("is silent for a matched profile, a switched-off site and no origin", () => {
    expect(badgeFor(config({ profiles: [profile("a", "on")] }), SITE)).toBeNull();
    expect(badgeFor(config({ profiles: [profile("a", "pending")], offOrigins: [SITE] }), SITE)).toBeNull();
    expect(badgeFor(config(), null)).toBeNull();
  });

  it("does not count a declined entry as waiting", () => {
    expect(badgeFor(config({ profiles: [profile("a", "declined")] }), SITE)?.title).toContain("not assigned, local");
  });

  it("is silent for a claimed site whose hub connection is missing: assigned, not unassigned", () => {
    const orphan = { ...profile("a", "on"), connectionId: "gone" };
    expect(badgeFor(config({ profiles: [orphan] }), SITE)).toBeNull();
    const catchAll = profile("c", undefined, "Shop");
    expect(badgeFor(config({ profiles: [orphan, catchAll], catchAllProfileId: "c" }), SITE)).toBeNull();
  });
});
