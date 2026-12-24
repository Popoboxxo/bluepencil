/**
 * Paste connection (FR-6.39): read a connection block and merge it into the config.
 *
 * The pasted text is untrusted. A block with any invalid field is refused as a whole, unknown fields
 * are only named, and no error repeats a pasted value. A paste never changes the endpoint of an
 * existing connection, and a credential only ever reaches the connection whose endpoint the block
 * names. Nothing here stores anything.
 *
 * Pure: no `chrome.*`, no DOM, and no function changes its input.
 */
import {
  endpointKey,
  parseSiteOrigin,
  wakeConnection,
  type ExtensionConfig,
  type HubConnection,
  type Profile,
} from "./profiles";
import { DEFAULT_SETTINGS, expiryOfToken } from "./settings";

/** In bytes of UTF-8. */
export const CONNECTION_BLOCK_LIMIT = 64 * 1024;

const MAX_APPS = 50;
const MAX_ORIGINS = 20;
const MAX_TEXT = 200;

export interface ConnectionBlock {
  endpoint: string;
  environment: "dev" | "staging" | "live";
  auth: "none" | "secret" | "token";
  token: string;
  deviceName: string;
  apps: { id: string; name: string; origins: string[] }[];
}

export type BlockResult =
  | { ok: true; block: ConnectionBlock; ignored: string[]; needsCredential: boolean }
  | { ok: false; error: string };

type App = ConnectionBlock["apps"][number];

const BLOCK_FIELDS = ["bluepencilConnection", "endpoint", "environment", "auth", "token", "deviceName", "apps"];
const APP_FIELDS = ["id", "name", "origins"];

/** A refusal; its message is shown to the user and never contains pasted text. */
class Refusal extends Error {}

function refuse(message: string): never {
  throw new Refusal(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownFields(value: Record<string, unknown>, known: string[], prefix = ""): string[] {
  return Object.keys(value)
    .filter((key) => !known.includes(key))
    .map((key) => prefix + key);
}

/** An optional or required one-line text without control characters. */
function textOf(value: unknown, field: string, required: boolean): string {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > MAX_TEXT || /\p{Cc}/u.test(value)) refuse(`invalid ${field}`);
  if (required && value.trim() === "") refuse(`invalid ${field}`);
  return value;
}

/**
 * The canonical endpoint, so the preview shows the address that is really contacted. Stricter than
 * `endpointKey`: the URL parser would silently drop an empty query, fragment or user name, strip line
 * breaks and read a backslash as a slash.
 */
function endpointOf(value: unknown): string {
  const plain = typeof value === "string" && /^https?:\/\/(?![^/]*@)[^\s\\?#\p{Cc}]+$/iu.test(value);
  return (plain ? endpointKey(value) : null) ?? refuse("unusable endpoint");
}

/** An HTTP header value. A `<…>` placeholder counts as empty, so it is asked for instead of stored. */
function tokenOf(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string" || !/^[\x20-\x7e\x80-\xff]*$/.test(value)) refuse("invalid token");
  const token = value.trim();
  return /^<[^<>]*>$/.test(token) ? "" : token;
}

function appOf(value: unknown, index: number, ignored: string[]): App {
  const field = `apps[${index}]`;
  if (!isRecord(value)) refuse(`invalid ${field}`);
  const { origins } = value;
  if (!Array.isArray(origins) || origins.length > MAX_ORIGINS) refuse(`invalid ${field}.origins`);
  const sites = origins.map((origin) => parseSiteOrigin(origin) ?? refuse(`invalid origin in ${field}`));
  ignored.push(...unknownFields(value, APP_FIELDS, `${field}.`));
  return {
    id: textOf(value.id, `${field}.id`, true),
    name: textOf(value.name, `${field}.name`, true),
    origins: [...new Set(sites)],
  };
}

function read(text: string): BlockResult {
  if (text.length > CONNECTION_BLOCK_LIMIT || new TextEncoder().encode(text).length > CONNECTION_BLOCK_LIMIT) {
    refuse("the block is larger than 64 KiB");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    refuse("this is not a connection block");
  }
  if (!isRecord(value) || value.bluepencilConnection !== 1) refuse("this is not a connection block of version 1");
  const { environment, auth, apps } = value;
  if (environment !== "dev" && environment !== "staging" && environment !== "live") refuse("invalid environment");
  if (auth !== "none" && auth !== "secret" && auth !== "token") refuse("invalid auth");
  if (!Array.isArray(apps) || apps.length > MAX_APPS) refuse("invalid apps");

  const ignored = unknownFields(value, BLOCK_FIELDS);
  const token = tokenOf(value.token);
  const block: ConnectionBlock = {
    endpoint: endpointOf(value.endpoint),
    environment,
    auth,
    token: auth === "none" ? "" : token,
    deviceName: textOf(value.deviceName, "deviceName", false),
    apps: apps.map((entry, index) => appOf(entry, index, ignored)),
  };
  if (new Set(block.apps.map((entry) => entry.id)).size !== block.apps.length) refuse("two apps share an id");
  return { ok: true, block, ignored, needsCredential: auth !== "none" && block.token === "" };
}

export function parseConnectionBlock(text: string): BlockResult {
  try {
    return read(text);
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, error: error.message };
    throw error;
  }
}

// --- applying ------------------------------------------------------------------------------------

function connectionFor(config: ExtensionConfig, block: ConnectionBlock): HubConnection | undefined {
  return config.connections.find((entry) => endpointKey(entry.endpoint) === block.endpoint);
}

/** The profile an earlier paste or refresh made for this app of this hub. */
function hubProfileOf(config: ExtensionConfig, connectionId: string | undefined, appId: string): Profile | undefined {
  return config.profiles.find(
    (entry) => entry.source === "hub" && entry.connectionId === connectionId && entry.hubAppId === appId,
  );
}

/**
 * Every origin of the block, with the name of who already has it `on`: another profile, or an earlier
 * app of the same block. Such an origin cannot be ticked, as two claims would be a conflict.
 */
export function previewOrigins(
  config: ExtensionConfig,
  block: ConnectionBlock,
): { appId: string; origin: string; takenBy: string | null }[] {
  const connectionId = connectionFor(config, block)?.id;
  const inBlock = new Map<string, string>();
  return block.apps.flatMap((app) => {
    const own = connectionId === undefined ? undefined : hubProfileOf(config, connectionId, app.id);
    return app.origins.map((origin) => {
      const owner = config.profiles.find(
        (profile) =>
          profile !== own && profile.origins.some((entry) => entry.origin === origin && entry.state === "on"),
      );
      const takenBy = owner ? owner.appNameOverride || owner.appName || owner.id : (inBlock.get(origin) ?? null);
      // Only a free origin is claimed: an app refused here must not block its owner.
      if (takenBy === null) inBlock.set(origin, app.name);
      return { appId: app.id, origin, takenBy };
    });
  });
}

/** An id nothing uses or refers to: a dangling reference must not come to life with a new hub. */
function freeId(base: string, used: Set<string | null>): string {
  let id = base;
  for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

function newConnectionId(config: ExtensionConfig): string {
  const used = new Set([
    ...config.connections.map((entry) => entry.id),
    ...config.profiles.map((entry) => entry.connectionId),
  ]);
  let n = 1;
  while (used.has(`conn-${n}`)) n += 1;
  return `conn-${n}`;
}

/**
 * Add the hub of a block, or wake the connection that has its endpoint, and turn its apps into hub
 * profiles. `ticked` origins are `on`, the block's other origins `declined`. The catch-all and
 * `offOrigins` stay as they are.
 *
 * `choice.token` is the credential the user typed for a placeholder. It is checked like a pasted one and
 * an `Error` without the value is thrown for an unusable one. An existing connection takes the
 * pasted credential only with `replaceCredential`, and never an empty one.
 */
export function applyConnectionBlock(
  config: ExtensionConfig,
  block: ConnectionBlock,
  choice: { ticked: string[]; token?: string; replaceCredential: boolean },
): ExtensionConfig {
  const token = block.auth === "none" ? "" : tokenOf(choice.token?.trim()) || block.token;
  const credential = { auth: block.auth, token, tokenExpiresAt: expiryOfToken(token) };
  const existing = connectionFor(config, block);
  const connectionId = existing?.id ?? newConnectionId(config);

  let connections: HubConnection[];
  if (existing === undefined) {
    connections = [
      ...config.connections,
      {
        id: connectionId,
        endpoint: block.endpoint,
        ...credential,
        deviceName: block.deviceName,
        allowInsecureEndpoint: false,
        hubOrigins: "apply",
        dormant: false,
      },
    ];
  } else {
    const replace = choice.replaceCredential && (block.auth === "none" || token !== "");
    connections = config.connections.map((entry) =>
      // By entry, not by id: only the connection with the block's endpoint may take its credential.
      replace && entry === existing
        ? { ...entry, ...credential, deviceName: block.deviceName || entry.deviceName }
        : entry,
    );
  }

  const ticked = new Set(choice.ticked.map(parseSiteOrigin));
  const free = new Set(
    previewOrigins(config, block)
      .filter((entry) => entry.takenBy === null)
      .map((entry) => JSON.stringify([entry.appId, entry.origin])),
  );
  const profiles = [...config.profiles];
  for (const app of block.apps) {
    const known = existing && hubProfileOf(config, existing.id, app.id);
    const listed: Profile["origins"] = app.origins.map((origin) => ({
      origin,
      state: ticked.has(origin) && free.has(JSON.stringify([app.id, origin])) ? "on" : "declined",
    }));
    if (known === undefined) {
      profiles.push({
        id: freeId(`hub:${connectionId}:${app.id}`, new Set(profiles.map((entry) => entry.id))),
        appName: app.name,
        connectionId,
        environment: block.environment,
        sessionLabel: DEFAULT_SETTINGS.sessionLabel,
        sessionStrategy: DEFAULT_SETTINGS.sessionStrategy,
        source: "hub",
        hubAppId: app.id,
        origins: listed,
      });
      continue;
    }
    // Local overrides stay; origins the block does not mention keep their state.
    const origins = new Map([...known.origins, ...listed].map((entry) => [entry.origin, entry.state]));
    profiles[profiles.indexOf(known)] = {
      ...known,
      appName: app.name,
      environment: block.environment,
      origins: [...origins].map(([origin, state]) => ({ origin, state })),
    };
  }

  return wakeConnection({ ...config, connections, profiles }, connectionId);
}
