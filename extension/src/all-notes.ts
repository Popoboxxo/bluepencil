/**
 * All notes of one used hub, for the extension's own review page only (FR-6.35).
 *
 * A page gets the notes of its own site through `hub-site.ts`. This is the one way to all of them, and
 * it is separate on purpose: another message, a connection id as its only parameter, and a sender check
 * that no website, content script or other extension can pass, because the browser fills in the fields
 * it looks at. The request is always `GET {base}/notes` and runs under the same rules as a relayed one
 * (`hub-fetch.ts`).
 */
import { isRecord, runHubRequest, validateHubRequest, type HubFetchDeps, type HubFetchPolicy } from "./hub-fetch";

/** Sent by `review.ts`. The bridge has no page kind that leads to it. */
export const ALL_NOTES_MESSAGE = "bluepencil:list-all-notes";

/** What the page needs to say why there is no list. `message` never contains a credential. */
export type AllNotesReply =
  | { ok: true; notes: unknown[] }
  | { ok: false; error: { code: string; message: string } };

export function refuseAllNotes(code: string, message: string): AllNotesReply {
  return { ok: false, error: { code, message } };
}

/**
 * Is the sender the review page of this extension?
 *
 * `id` alone would not do: a content script on a website carries it too. `origin` and `url` name the
 * document that sent the message. `sender.tab` says nothing here, since the review page is opened in one.
 */
export function isReviewPage(
  sender: { id?: string; origin?: string; url?: string } | undefined,
  own: { id: string; reviewUrl: string },
): boolean {
  return (
    sender?.id === own.id &&
    sender.origin === `chrome-extension://${own.id}` &&
    sender.url?.split(/[?#]/, 1)[0] === own.reviewUrl
  );
}

/** One `GET {base}/notes`. The answer is a list or a named reason; the page validates the notes. */
export async function listAllNotes(policy: HubFetchPolicy, deps: HubFetchDeps): Promise<AllNotesReply> {
  const validated = validateHubRequest(
    {
      method: "GET",
      url: `${policy.endpoint.trim().replace(/\/+$/, "")}/notes`,
      headers: { accept: "application/json" },
    },
    policy,
  );
  if (!validated.ok) return validated;
  const reply = await runHubRequest(validated.request, policy, deps);
  if (!reply.ok) return reply;
  if (reply.status === 401 || reply.status === 403) {
    return refuseAllNotes("unauthorised", `the hub refused the credential (${reply.status})`);
  }
  if (reply.status < 200 || reply.status >= 300) {
    return refuseAllNotes("hub_error", `the hub answered ${reply.status}`);
  }
  const notes = noteList(reply.body);
  return notes === undefined
    ? refuseAllNotes("invalid_response", "the hub did not answer with a note list")
    : { ok: true, notes };
}

function noteList(body: string | null): unknown[] | undefined {
  try {
    const payload = JSON.parse(body ?? "") as unknown;
    const notes = isRecord(payload) ? payload.notes : payload;
    return Array.isArray(notes) ? notes : undefined;
  } catch {
    return undefined;
  }
}
