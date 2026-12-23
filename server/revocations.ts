/**
 * The revocation list file (`--revoked-tokens`): reading it, and creating it on the first run.
 *
 * Fail-closed is the rule: a file that exists but cannot be read, is not JSON or is not a list of
 * ids stops the start, because an empty list instead would let every revoked device back in. A file
 * that does **not** exist is a different fact. On a genuine first run (K15b: the hub has neither a
 * store nor a device registry yet) it is created, and the start says so: creating it proves that a
 * later revocation can be stored. On a hub that has been used before, a missing list means a mistyped
 * path, a lost file or a volume that was not mounted, so the start fails.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { errorText } from "./text";

/** The ids, "not there yet", or why the file cannot be used. */
export type RevocationListRead =
  | { kind: "ids"; ids: string[] }
  | { kind: "missing" }
  | { kind: "error"; error: string };

export function readRevocationList(path: string): RevocationListRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    return { kind: "error", error: `could not read ${path}: ${errorText(error)}` };
  }
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === "string")) {
    return { kind: "error", error: `${path} must contain a JSON array of token id strings` };
  }
  return { kind: "ids", ids: parsed as string[] };
}

/**
 * The list a starting hub enforces. Creates a missing file on a first run only, and throws when it
 * cannot. The exclusive flag keeps a file that appeared in the meantime (or a dangling link) from
 * being overwritten.
 */
export function openRevocationList(path: string, firstRun: boolean): { ids: string[]; created: boolean } {
  const read = readRevocationList(path);
  if (read.kind === "error") throw new Error(read.error);
  if (read.kind === "ids") return { ids: read.ids, created: false };
  if (!firstRun) {
    throw new Error(
      `the revocation list ${path} does not exist, but this hub has been used before — check the ` +
        `path, or create an empty list if nothing was revoked: echo '[]' > '${path.replaceAll("'", "'\\''")}'`,
    );
  }
  try {
    writeFileSync(path, "[]\n", { encoding: "utf8", flag: "wx" });
  } catch (error) {
    throw new Error(`could not create the revocation list ${path}: ${errorText(error)}`);
  }
  return { ids: [], created: true };
}
