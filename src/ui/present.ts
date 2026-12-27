/**
 * Presentation mode (FR-20).
 *
 * A layer on top of the annotation layer, not a second data layer: it reads the *same* store, so a
 * speaker note is an ordinary note (FR-15.3 — one store, one schema) and an agent can write it with
 * `create_note` over MCP or the hub without learning anything about this module.
 *
 * Three states, and the third is not a variant of the second:
 *
 *   off  — the layer is untouched; the host page behaves as if this file did not exist.
 *   read — presenter panel: talk clock, the cue that is due now, notes per chapter, read only.
 *   edit — the same panel, but notes can be written and timed from it.
 *
 * The audience view (FR-20.6) is a second browser tab of the *same* origin, addressed by
 * `?bp-present=1`. It talks to the presenter tab over a `BroadcastChannel` — no server, no new
 * dependency, and nothing that leaves the machine (FR-9.4/NFR-7). It is read-only by construction:
 * an audience tab never gets a write path, the same stance as a live system being admin-only
 * (FR-14.6).
 *
 * Keyboard: the mode owns a profile of its own, and every key it claims is one no host page uses
 * for navigation (`j`/`k`/`0`–`9` stay with the host — see the table in docs/REQUIREMENTS.md FR-20.8).
 * `Escape` is shared with the layer's cancel, which is why leaving the mode is the same gesture.
 */

import { formatCue } from "../core/export/markdown";
import type { MessageKey } from "../i18n";
import type { Note } from "../core/model";

/** What the mode is doing right now. */
export type PresentMode = "off" | "read" | "edit";

/** Which side of the handshake a tab is on. */
export type PresentRole = "presenter" | "audience";

export interface PresentationOptions {
  /** Where the note set comes from — the very store the layer annotates with. */
  notes(): Note[];
  /** Renders one note as a presenter line; defaults to the note body. */
  renderNote?: (note: Note) => string;
  /** Chapter label for a note, normally the host's current section. */
  routeOf?: (note: Note) => string | undefined;
  /** Called when a note is written from the panel; the layer's store does the persisting. */
  onWrite?: (id: string, body: string) => void;
  /** Called when a cue is retimed from the panel. */
  onRetime?: (id: string, at: number) => void;
  /** Overrides the audience tab URL; used by the fixture and by tests. */
  audienceUrl?: () => string;
  language?: string;
  t?: (key: MessageKey) => string;
  onError?: (err: unknown) => void;
}

export interface PresentationHandle {
  readonly mode: PresentMode;
  setMode(mode: PresentMode): void;
  toggle(): void;
  /** Opens the audience tab (FR-20.6). Returns false when the browser refused the popup. */
  openAudience(): boolean;
  /** Presenter clock in seconds since the talk was started; 0 when stopped. */
  elapsed(): number;
  /** Whether the clock is currently advancing. One key drives both directions (FR-20.5). */
  elapsedRunning(): boolean;
  start(): void;
  pause(): void;
  reset(): void;
  /** Feeds a store change into the panel. */
  refresh(notes: Note[]): void;
  /** Tears the panel down and drops every listener, timer and channel (FR-12.2). */
  destroy(): void;
}

const TICK_MS = 250;
const CHANNEL = "bluepencil:present";

type BusMessage =
  | { kind: "hello"; role: PresentRole; mode: PresentMode }
  | { kind: "ready"; role: PresentRole }
  | { kind: "cue"; route?: string; label?: string }
  | { kind: "time"; elapsed: number; running: boolean }
  | { kind: "notes-updated" };

/** A cue in talk order. Notes without timing are appended after the timed ones, by creation. */
export interface Cue {
  note: Note;
  at: number;
  duration?: number;
  label?: string;
  route?: string;
}

/**
 * The talk plan: timed notes in order, with the total planned length. A note with no `timing` is a
 * valid note that simply has no place on the clock — it stays in the panel, sorted last, because a
 * speaker still wants to read it.
 */
export function readCues(notes: Note[], routeOf?: (note: Note) => string | undefined): Cue[] {
  const timed = notes.filter((note): note is Note & { timing: NonNullable<Note["timing"]> } =>
    note.timing !== undefined,
  );
  const untimed = notes.filter((note) => note.timing === undefined);
  const byAt = (a: Cue, b: Cue): number => a.at - b.at || a.note.createdAt.localeCompare(b.note.createdAt);
  return [
    ...timed
      .map((note) => ({
        note,
        at: note.timing.at,
        duration: note.timing.duration,
        label: note.timing.label,
        route: note.anchor.route ?? routeOf?.(note),
      }))
      .sort(byAt),
    ...untimed.map((note) => ({ note, at: Number.POSITIVE_INFINITY, route: note.anchor.route ?? routeOf?.(note) })),
  ];
}

/** Total planned talk length in seconds: the sum of the cues' own durations. */
export function totalDuration(cues: Cue[]): number {
  return cues.reduce((sum, cue) => sum + (cue.duration ?? 0), 0);
}

/** The cue that is due at `elapsed`, i.e. the last one that has not run out yet. */
export function currentCue(cues: Cue[], elapsed: number): Cue | undefined {
  let found: Cue | undefined;
  for (const cue of cues) {
    if (!Number.isFinite(cue.at)) break;
    if (cue.at <= elapsed) found = cue;
    else break;
  }
  return found;
}


interface PresentationState {
  options: PresentationOptions;
  doc: Document;
  t: (key: MessageKey) => string;
  mode: PresentMode;
  role: PresentRole;
  notes: Note[];
  root: HTMLElement | null;
  clockEl: HTMLElement | null;
  modeEl: HTMLButtonElement | null;
  listEl: HTMLElement | null;
  cues: Cue[];
  activeCueId: string | null;
  ticker: number | null;
  elapsed: number;
  lastTick: number;
  running: boolean;
  channel: BroadcastChannel | null;
}

function presentSend(st: PresentationState, message: BusMessage): void {
  st.channel?.postMessage({ ...message, role: st.role } as BusMessage);
}

function presentBusOpen(st: PresentationState): void {
  if (typeof BroadcastChannel === "undefined" || st.channel) return;
  try {
    st.channel = new BroadcastChannel(CHANNEL);
  } catch (error) {
    st.options.onError?.(error);
  }
}

function presentBusOn(st: PresentationState, handler: (message: BusMessage) => void): void {
  if (!st.channel) return;
  st.channel.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as { role?: PresentRole; message?: BusMessage } | null;
    if (data?.role === st.role || data?.role === undefined) handler(data?.message as BusMessage);
  });
}

function presentBusClose(st: PresentationState): void {
  st.channel?.close();
  st.channel = null;
}

function presentAudienceUrl(st: PresentationState): string {
  if (st.options.audienceUrl) return st.options.audienceUrl();
  const url = new URL(st.doc.defaultView?.location.href ?? "about:blank");
  url.searchParams.set("bp-present", "1");
  url.searchParams.set("bp-mode", "read");
  return url.toString();
}

function presentOpenAudience(st: PresentationState): boolean {
  const view = st.doc.defaultView;
  if (!view) return false;
  const opened = view.open(presentAudienceUrl(st), "bluepencil-audience", "width=1280,height=800,noopener");
  if (!opened) st.options.onError?.(new Error("popup blocked"));
  return opened !== null;
}

function presentRenderClock(st: PresentationState): void {
  if (!st.clockEl) return;
  const planned = totalDuration(st.cues);
  st.clockEl.textContent = `${formatCue(st.elapsed)} / ${formatCue(planned)}`;
  st.clockEl.classList.toggle("bp-is-over", planned > 0 && st.elapsed > planned);
}

function presentChapterLabel(st: PresentationState, cue: Cue): string {
  return cue.route ?? cue.label ?? st.t("present.unplaced" as MessageKey);
}

function presentSyncCurrentCue(st: PresentationState): void {
  if (!st.listEl) return;
  const nextId = currentCue(st.cues, st.elapsed)?.note.id ?? null;
  if (nextId === st.activeCueId) return;
  for (const item of st.listEl.querySelectorAll<HTMLElement>(".bp-present-item")) {
    const isCurrent = item.getAttribute("data-bp-note-id") === nextId;
    item.classList.toggle("is-current", isCurrent);
    if (isCurrent) item.setAttribute("aria-current", "true");
    else item.removeAttribute("aria-current");
  }
  st.activeCueId = nextId;
}

function presentTick(st: PresentationState): void {
  const now = Date.now();
  st.elapsed += (now - st.lastTick) / 1000;
  st.lastTick = now;
  presentRenderClock(st);
  presentSyncCurrentCue(st);
  presentSend(st, { kind: "time", elapsed: st.elapsed, running: st.running });
}

function presentRenderNoteItem(st: PresentationState, cue: Cue, active: Cue | undefined): HTMLLIElement {
  const item = st.doc.createElement("li");
  item.className = "bp-present-item";
  item.setAttribute("data-bp-note-id", cue.note.id);
  if (active?.note.id === cue.note.id) {
    item.classList.add("is-current");
    item.setAttribute("aria-current", "true");
  }
  const meta = st.doc.createElement("p");
  meta.className = "bp-present-meta";
  meta.textContent = Number.isFinite(cue.at) ? formatCue(cue.at) : presentChapterLabel(st, cue);
  const body = st.doc.createElement("p");
  body.className = "bp-present-body";
  const rendered = st.options.renderNote?.(cue.note) ?? cue.note.body;
  body.textContent = rendered;
  item.append(meta, body);
  if (st.mode === "edit") {
    const editor = st.doc.createElement("textarea");
    editor.className = "bp-present-textarea";
    editor.value = rendered;
    editor.setAttribute("aria-label", st.t("present.editLabel" as MessageKey));
    editor.addEventListener("change", () => st.options.onWrite?.(cue.note.id, editor.value));
    item.append(editor);
  }
  return item;
}

function presentRenderPanel(st: PresentationState): void {
  if (!st.root || !st.listEl) return;
  st.cues = readCues(st.notes, st.options.routeOf);
  const active = currentCue(st.cues, st.elapsed);
  st.activeCueId = active?.note.id ?? null;
  st.listEl.textContent = "";
  let lastRoute: string | undefined;
  for (const cue of st.cues) {
    if (cue.route !== undefined && cue.route !== lastRoute) {
      const heading = st.doc.createElement("li");
      heading.className = "bp-present-chapter";
      heading.textContent = cue.route;
      st.listEl.append(heading);
      lastRoute = cue.route;
    }
    st.listEl.append(presentRenderNoteItem(st, cue, active));
  }
  if (st.modeEl) {
    st.modeEl.textContent = st.mode === "edit" ? st.t("present.edit" as MessageKey) : st.t("present.read" as MessageKey);
    st.modeEl.setAttribute("aria-pressed", String(st.mode === "edit"));
  }
  presentRenderClock(st);
}

function presentEnsurePanel(st: PresentationState): void {
  if (st.root || st.role === "audience") return;
  st.root = st.doc.createElement("section");
  st.root.className = "bp-present";
  st.root.setAttribute("data-bp-part", "presentation");
  st.root.setAttribute("data-bp-mode", st.mode);
  st.root.setAttribute("data-bp-slot", "bottom-start");
  st.root.setAttribute("role", "region");
  st.root.setAttribute("aria-label", st.t("present.panelLabel" as MessageKey));

  const bar = st.doc.createElement("header");
  bar.className = "bp-present-bar";
  st.clockEl = st.doc.createElement("span");
  st.clockEl.className = "bp-present-clock";
  st.clockEl.setAttribute("role", "timer");
  st.clockEl.setAttribute("aria-live", "off");
  st.modeEl = st.doc.createElement("button");
  st.modeEl.type = "button";
  st.modeEl.className = "bp-present-mode";
  st.modeEl.addEventListener("click", () => presentSetMode(st, st.mode === "edit" ? "read" : "edit"));
  const audience = st.doc.createElement("button");
  audience.type = "button";
  audience.className = "bp-present-audience";
  audience.setAttribute("data-bp-action", "audience");
  audience.textContent = st.t("present.audience" as MessageKey);
  audience.addEventListener("click", () => presentOpenAudience(st));
  bar.append(st.clockEl, st.modeEl, audience);

  st.listEl = st.doc.createElement("ol");
  st.listEl.className = "bp-present-list";
  st.listEl.setAttribute("data-bp-part", "presentation-list");
  st.root.append(bar, st.listEl);
  st.doc.body.append(st.root);
}

function presentTeardownPanel(st: PresentationState): void {
  st.root?.remove();
  st.root = null;
  st.clockEl = null;
  st.modeEl = null;
  st.listEl = null;
}

function presentStopTicker(st: PresentationState): void {
  if (st.ticker !== null) {
    st.doc.defaultView?.clearInterval(st.ticker);
    st.ticker = null;
  }
  st.running = false;
}

function presentStartTicker(st: PresentationState): void {
  if (st.mode === "off" || st.ticker !== null) return;
  st.lastTick = Date.now();
  st.ticker = st.doc.defaultView?.setInterval(() => presentTick(st), TICK_MS) ?? null;
}

function presentApplyMode(st: PresentationState): void {
  if (st.root) st.root.setAttribute("data-bp-mode", st.mode);
  if (st.mode === "off") {
    if (st.role === "presenter") {
      presentStopTicker(st);
      presentTeardownPanel(st);
    } else {
      st.root?.setAttribute("hidden", "");
    }
  } else if (st.role === "presenter") {
    presentEnsurePanel(st);
    presentRenderPanel(st);
  }
  st.doc.dispatchEvent(new CustomEvent("bp:present", { detail: { mode: st.mode, role: st.role } }));
}

function presentSetMode(st: PresentationState, next: PresentMode): void {
  if (st.mode === next) return;
  st.mode = next;
  presentApplyMode(st);
  presentSend(st, { kind: "hello", role: st.role, mode: st.mode });
}

function presentStart(st: PresentationState): void {
  if (st.running) return;
  st.running = true;
  st.lastTick = Date.now();
  presentStartTicker(st);
  presentSend(st, { kind: "time", elapsed: st.elapsed, running: true });
}

function presentPause(st: PresentationState): void {
  if (!st.running) return;
  presentTick(st);
  st.running = false;
  presentStopTicker(st);
  presentSend(st, { kind: "time", elapsed: st.elapsed, running: false });
}

function presentReset(st: PresentationState): void {
  st.elapsed = 0;
  st.running = false;
  presentStopTicker(st);
  presentRenderClock(st);
  presentSend(st, { kind: "time", elapsed: 0, running: false });
}

function presentRefresh(st: PresentationState, next: Note[]): void {
  st.notes = next;
  presentRenderPanel(st);
  presentSend(st, { kind: "notes-updated" });
}

function presentDestroy(st: PresentationState): void {
  presentStopTicker(st);
  presentTeardownPanel(st);
  presentBusClose(st);
  st.root = null;
}

function presentUrlState(st: PresentationState): { role: PresentRole; mode: PresentMode } {
  const search = st.doc.defaultView?.location.search;
  if (!search) return { role: st.role, mode: st.mode };
  const params = new URLSearchParams(search);
  if (params.get("bp-present") !== "1") return { role: st.role, mode: st.mode };
  return { role: "audience", mode: params.get("bp-mode") === "edit" ? "edit" : "read" };
}

export function createPresentation(options: PresentationOptions, doc: Document): PresentationHandle {
  const st: PresentationState = {
    options,
    doc,
    t: options.t ?? ((key: string) => key),
    mode: "off",
    role: "presenter",
    notes: options.notes(),
    root: null,
    clockEl: null,
    modeEl: null,
    listEl: null,
    cues: [],
    activeCueId: null,
    ticker: null,
    elapsed: 0,
    lastTick: 0,
    running: false,
    channel: null,
  };

  const handle: PresentationHandle = {
    get mode() {
      return st.mode;
    },
    setMode: (next) => presentSetMode(st, next),
    toggle() {
      presentSetMode(st, st.mode === "off" ? "read" : "off");
    },
    openAudience: () => presentOpenAudience(st),
    elapsed: () => st.elapsed,
    elapsedRunning: () => st.running,
    start: () => presentStart(st),
    pause: () => presentPause(st),
    reset: () => presentReset(st),
    refresh: (next) => presentRefresh(st, next),
    destroy: () => presentDestroy(st),
  };

  const initial = presentUrlState(st);
  st.role = initial.role;
  st.mode = initial.mode;
  presentBusOpen(st);
  if (st.mode !== "off") presentApplyMode(st);
  if (st.role === "audience") {
    presentSend(st, { kind: "hello", role: st.role, mode: st.mode });
    presentBusOn(st, (message) => {
      if (message.kind === "time") {
        st.elapsed = message.elapsed;
        presentRenderClock(st);
      }
    });
  }
  return handle;
}
