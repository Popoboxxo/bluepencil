/**
 * The hub app list `apps.json` (FR-6.40): which page origins belong to which app.
 *
 * A missing file is the normal empty start. A file that exists but cannot be used is reported, never
 * read as empty: the next write would otherwise replace the operator's list.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { INVALID_ORIGIN_MESSAGE, parseOriginInput } from "../src/core/origin";
import { writeAtomic } from "./atomic-write";
import { errorText } from "./text";

export interface HubApp {
  id: string;
  name: string;
  origins: string[];
}

export interface AppList {
  revision: number;
  apps: HubApp[];
}

export const APP_LIMITS = { apps: 50, origins: 20, name: 200 } as const;

type Refusal = { ok: false; code: "invalid_payload" | "invalid_origin"; message: string };

/** Where the list lives: next to the store file, like the device registry. */
export function appsPathFor(storePath: string | undefined): string | undefined {
  if (storePath === undefined) return undefined;
  return join(dirname(storePath), "apps.json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function refuse(message: string, code: Refusal["code"] = "invalid_payload"): Refusal {
  return { ok: false, code, message };
}

/**
 * Checks a whole replacement list against the limits and the current ids. An entry without an id gets
 * one; unknown fields are dropped. Messages name positions, never the refused value.
 */
export function validateApps(
  input: unknown,
  current: AppList,
  newId: () => string,
): { ok: true; apps: HubApp[] } | Refusal {
  if (!Array.isArray(input)) return refuse("apps must be an array");
  if (input.length > APP_LIMITS.apps) return refuse(`at most ${APP_LIMITS.apps} apps`);

  const known = new Set(current.apps.map((app) => app.id));
  const usedIds = new Set<string>();
  const usedOrigins = new Set<string>();
  const apps: HubApp[] = [];

  for (const [index, entry] of input.entries()) {
    const at = `apps[${index}]`;
    if (!isRecord(entry)) return refuse(`${at} must be an object`);
    const { id, name, origins } = entry;
    if (id !== undefined && (typeof id !== "string" || !known.has(id) || usedIds.has(id))) {
      return refuse(`${at}.id is unknown or repeated; leave it out for a new app`);
    }
    if (typeof name !== "string" || name.trim() === "" || name.length > APP_LIMITS.name) {
      return refuse(`${at}.name must have 1 to ${APP_LIMITS.name} characters`);
    }
    if (!Array.isArray(origins) || origins.length > APP_LIMITS.origins) {
      return refuse(`${at}.origins must be an array of at most ${APP_LIMITS.origins} origins`);
    }
    const accepted: string[] = [];
    for (const [position, value] of origins.entries()) {
      const parsed = parseOriginInput(value);
      // Only the canonical spelling: what is stored is what the operator sent.
      if (!parsed.ok || parsed.origin === null || parsed.origin !== value || value.includes("*")) {
        return refuse(`${at}.origins[${position}]: ${INVALID_ORIGIN_MESSAGE}`, "invalid_origin");
      }
      if (usedOrigins.has(parsed.origin)) {
        return refuse(`${at}.origins[${position}] is listed twice; an origin belongs to one app`);
      }
      usedOrigins.add(parsed.origin);
      accepted.push(parsed.origin);
    }
    const ownId = id ?? newId();
    usedIds.add(ownId);
    apps.push({ id: ownId, name, origins: accepted });
  }
  return { ok: true, apps };
}

/** Reads the list. A missing path or file is revision 0; every other problem is an error. */
export function readApps(path: string | undefined): { ok: true; list: AppList } | { ok: false; error: string } {
  if (path === undefined) return { ok: true, list: { revision: 0, apps: [] } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, list: { revision: 0, apps: [] } };
    return { ok: false, error: `the app list ${path} could not be read: ${errorText(error)}` };
  }
  const invalid = (problem: string) => ({ ok: false as const, error: `the app list ${path} is invalid: ${problem}` });
  if (!isRecord(parsed)) return invalid("it must be an object");
  const { revision, apps } = parsed;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
    return invalid("revision must be a non-negative integer");
  }
  if (!Array.isArray(apps)) return invalid("apps must be an array");
  // A stored entry always has its id, so the stored ids are the known ones and none is invented.
  const stored: HubApp[] = [];
  for (const entry of apps) {
    if (!isRecord(entry) || typeof entry.id !== "string" || entry.id === "") {
      return invalid('every app needs a string "id"');
    }
    stored.push({ id: entry.id, name: "", origins: [] });
  }
  const checked = validateApps(apps, { revision, apps: stored }, () => "");
  if (!checked.ok) return invalid(checked.message);
  return { ok: true, list: { revision, apps: checked.apps } };
}

export function writeApps(path: string, list: AppList): void {
  writeAtomic(path, JSON.stringify(list, null, 2));
}
