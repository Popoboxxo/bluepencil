/// <reference path="./review-data.d.ts" />
/**
 * The all-notes list of the review page (FR-6.35): read every note, grouped and filtered by site, page,
 * session label and status. Read-only.
 *
 * Local notes come from `chrome.storage.local`, those of each used hub through the worker (`all-notes.ts`), so this
 * page still makes no request of its own and keeps `connect-src 'none'`. Notes are untrusted input, from
 * a hub in particular: every value is written with `textContent`, there is no link and no markup.
 */
import { compareCodeUnits, compareForReview, migrateNote, placeOriginOf } from "../../dist/data.js";
import type { Note } from "../../dist/data.js";
import type { AllNotesReply } from "./all-notes";
import {
  NOTES_LIST_STRINGS,
  notesListLanguage,
  type NotesListLanguage,
  type NotesListText,
} from "./notes-list-i18n";
import type { OriginGroup } from "./review";
import { redactEndpoint } from "./connection";
import { ambiguousConnections, effectiveConfig, endpointKey, referencedConnections, type ExtensionConfig } from "./profiles";

export interface NotesListDeps {
  /** Reads the note stores of this browser: `aggregateOriginStores`, as the page's store section uses it. */
  readStores(entries: Record<string, unknown>): OriginGroup[];
  /** Ask the worker for the notes of one hub some profile uses. */
  askHub(connectionId: string): Promise<unknown>;
  /** The browser's languages, for the `auto` setting. */
  languages: readonly string[];
}

interface ListedNote {
  note: Note;
  /** `null` is "without one", which is a group and a filter of its own. */
  site: string | null;
  page: string | null;
  label: string | null;
  status: Note["status"];
  /** The hub's endpoint (origin and base path); `null` is this browser. */
  hub: string | null;
}

interface Loaded {
  notes: ListedNote[];
  unreadable: number;
  problems: { hub: string; reason: string }[];
  /** Hubs that were not asked, because several stored connections have the same id. */
  ambiguous: string[];
  notReachable: boolean;
}

type Facet = "site" | "page" | "label" | "status";

const FACETS: readonly Facet[] = ["site", "page", "label", "status"];
const FILTERS = ["site", "label", "status"] as const satisfies readonly Facet[];
const NONE_TEXT = { site: "noSite", page: "noPage", label: "noLabel" } as const;

/** Values of the filter boxes. A value gets a prefix, so a label called "all" is not "All". */
const ALL = "all";
const NONE = "none";
const optionOf = (value: string | null): string => (value === null ? NONE : `=${value}`);

function listed(note: Note, site: string | null, hub: string | null): ListedNote {
  const route = note.anchor.route ?? "";
  return {
    note,
    site,
    page: route === "" ? null : `${site ?? ""}${route}`,
    label: note.sessionRef ?? null,
    status: note.status,
    hub,
  };
}

/** The stores in this browser. The storage key decides the site, as in the store section of the page. */
function localNotes(groups: readonly OriginGroup[]): { notes: ListedNote[]; unreadable: number } {
  const copied = new Set(groups.filter((group) => !group.legacy).flatMap((group) => group.notes.map((view) => view.note.id)));
  return {
    notes: groups.flatMap((group) =>
      group.notes
        // A legacy note that was copied to a site stays in the old store; it is still one note.
        .filter((view) => !group.legacy || !copied.has(view.note.id))
        .map((view) => listed(view.note, group.origin ?? placeOriginOf(view.note), null)),
    ),
    unreadable: groups.filter((group) => group.error !== undefined).length,
  };
}

function hubNotes(raw: readonly unknown[], hub: string): { notes: ListedNote[]; unreadable: number } {
  const notes: ListedNote[] = [];
  for (const entry of raw) {
    try {
      const note = migrateNote(entry);
      notes.push(listed(note, placeOriginOf(note), hub));
    } catch {
      // Counted and reported; one bad entry must not hide the others.
    }
  }
  return { notes, unreadable: raw.length - notes.length };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The worker's answer, or why there is none (a torn-down worker answers with nothing). */
async function askHub(deps: NotesListDeps, connectionId: string): Promise<AllNotesReply> {
  const failed = (message: string): AllNotesReply => ({ ok: false, error: { code: "network", message } });
  try {
    return ((await deps.askHub(connectionId)) as AllNotesReply | undefined) ?? failed("no answer");
  } catch (error) {
    return failed(messageOf(error));
  }
}

const hubName = (endpoint: string): string => endpointKey(endpoint) ?? redactEndpoint(endpoint);

/** One question per used hub. Notes are not merged: the same id on two hubs is listed twice. */
async function load(entries: Record<string, unknown>, config: ExtensionConfig, deps: NotesListDeps): Promise<Loaded> {
  const local = localNotes(deps.readStores(entries));
  const { localStore } = config.global;
  const answers = await Promise.all(
    referencedConnections(config).map(async ({ id, endpoint }) => ({
      hub: hubName(endpoint),
      reply: await askHub(deps, id),
    })),
  );
  const notes: ListedNote[] = [];
  const problems: Loaded["problems"] = [];
  let { unreadable } = local;
  for (const { hub, reply } of answers) {
    if (!reply.ok) {
      problems.push({ hub, reason: reply.error.message });
      continue;
    }
    const read = hubNotes(reply.notes, hub);
    notes.push(...read.notes);
    unreadable += read.unreadable;
  }
  return {
    notes: [...notes, ...local.notes],
    unreadable,
    problems,
    ambiguous: ambiguousConnections(config).map(({ endpoint }) => hubName(endpoint)),
    notReachable: localStore === "localStorage" || localStore === "memory",
  };
}

/** Distinct values in a fixed order; "without one" comes first, so it is not overlooked. */
function valuesOf(notes: readonly ListedNote[], facet: Facet): (string | null)[] {
  const values = [...new Set(notes.map((entry) => entry[facet]))];
  return values.sort((a, b) =>
    a === null || b === null ? Number(b === null) - Number(a === null) : compareCodeUnits(a, b),
  );
}

type Translate = (key: NotesListText, values?: Record<string, string | number>) => string;

function translator(language: NotesListLanguage): Translate {
  return (key, values = {}) =>
    NOTES_LIST_STRINGS[language][key].replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}

/** Choices outlive a reload of the list, not of the page. */
interface Choice {
  group: Facet;
  site: string;
  label: string;
  status: string;
}

class NotesListView {
  readonly #choice: Choice = { group: "site", site: ALL, label: ALL, status: ALL };

  constructor(
    private readonly doc: Document,
    private readonly root: Element,
    private readonly t: Translate,
    private readonly language: NotesListLanguage,
    private readonly reload: () => void,
  ) {}

  render(data: Loaded): void {
    const { t } = this;
    const results = this.#element("div", "bp-list-results");
    const show = (): void => this.#renderResults(results, data.notes);
    const problems = [
      ...data.problems.map(({ hub, reason }) => t("hubFailed", { hub, reason })),
      ...data.ambiguous.map((hub) => t("hubFailed", { hub, reason: t("sameId") })),
      data.unreadable === 0 ? null : t("unreadable", { count: data.unreadable }),
    ].filter((text) => text !== null);
    this.root.replaceChildren(
      ...problems.map((text) => {
        const line = this.#element("p", "bp-list-problem", text);
        line.setAttribute("role", "alert");
        return line;
      }),
      ...(data.notReachable ? [this.#element("p", "bp-list-hint", t("notReachable"))] : []),
      this.#controls(data.notes, show),
      results,
    );
    show();
  }

  message(text: string, role: "status" | "alert"): void {
    const line = this.#element("p", role === "alert" ? "bp-list-problem" : "bp-list-hint", text);
    line.setAttribute("role", role);
    this.root.replaceChildren(line);
  }

  #controls(notes: readonly ListedNote[], show: () => void): HTMLElement {
    const bar = this.#element("div", "bp-list-controls");
    bar.append(
      this.#select("group", this.t("group"), FACETS.map((facet) => [facet, this.t(facet)]), show),
      ...FILTERS.map((facet) =>
        this.#select(
          facet,
          this.t(facet),
          [[ALL, this.t("all")], ...valuesOf(notes, facet).map((value) => [optionOf(value), this.#name(facet, value)] as const)],
          show,
        ),
      ),
    );
    const button = this.#element("button", "bp-list-reload", this.t("reload"));
    button.type = "button";
    button.addEventListener("click", this.reload);
    bar.append(button);
    return bar;
  }

  #select(
    name: keyof Choice,
    caption: string,
    options: readonly (readonly [string, string])[],
    show: () => void,
  ): HTMLElement {
    const label = this.#element("label", "bp-list-control");
    const select = this.#element("select");
    select.name = name;
    select.append(
      ...options.map(([value, text]) => {
        const option = this.#element("option", undefined, text);
        option.value = value;
        return option;
      }),
    );
    // A value that a reload took away falls back to the first one.
    if (!options.some(([value]) => value === this.#choice[name])) {
      Object.assign(this.#choice, { [name]: options[0]?.[0] });
    }
    select.value = this.#choice[name];
    select.addEventListener("change", () => {
      Object.assign(this.#choice, { [name]: select.value });
      show();
    });
    label.append(this.#element("span", undefined, caption), select);
    return label;
  }

  #renderResults(target: Element, notes: readonly ListedNote[]): void {
    const { group } = this.#choice;
    const shown = notes.filter((entry) =>
      FILTERS.every((facet) => this.#choice[facet] === ALL || this.#choice[facet] === optionOf(entry[facet])),
    );
    const count = this.#element("p", "bp-list-hint", this.t("shown", { shown: shown.length, total: notes.length }));
    count.setAttribute("role", "status");
    target.replaceChildren(count);
    if (shown.length === 0) {
      target.append(this.#element("p", "bp-list-hint", this.t(notes.length === 0 ? "empty" : "noMatch")));
      return;
    }
    for (const value of valuesOf(shown, group)) {
      const members = shown
        .filter((entry) => entry[group] === value)
        .sort((a, b) => compareForReview(a.note, b.note));
      const section = this.#element("section", "bp-list-group");
      const list = this.#element("ul");
      list.append(...members.map((entry) => this.#note(entry)));
      section.append(this.#element("h2", undefined, `${this.#name(group, value)} (${members.length})`), list);
      target.append(section);
    }
  }

  #note({ note, site, label, status, hub }: ListedNote): HTMLElement {
    const item = this.#element("li", "bp-list-note");
    item.dataset.noteId = note.id;
    const facts = [
      this.t(status),
      this.t(note.type),
      this.#name("site", site),
      note.anchor.route ?? "",
      label ?? "",
      note.author,
      this.#date(note.createdAt),
      hub === null ? this.t("browser") : `${this.t("hub")} ${hub}`,
    ];
    item.append(
      this.#element("p", "bp-list-body", note.body),
      this.#element("p", "bp-list-meta", facts.filter((fact) => fact !== "").join(" · ")),
    );
    if (note.messages.length > 0) {
      const thread = this.#element("details");
      const messages = this.#element("ul");
      messages.append(
        ...note.messages.map((message) => {
          const entry = this.#element("li");
          entry.append(
            this.#element("p", "bp-list-body", message.text),
            this.#element("p", "bp-list-meta", `${message.author} · ${this.#date(message.ts)}`),
          );
          return entry;
        }),
      );
      thread.append(
        this.#element("summary", undefined, this.t("replies", { count: note.messages.length })),
        messages,
      );
      item.append(thread);
    }
    return item;
  }

  #name(facet: Facet, value: string | null): string {
    if (facet === "status") return this.t(value as Note["status"]);
    return value ?? this.t(NONE_TEXT[facet]);
  }

  #date(iso: string): string {
    return new Date(iso).toLocaleString(this.language, { dateStyle: "medium", timeStyle: "short" });
  }

  #element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const element = this.doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
}

/** Fill `root` with the list, and the page's own headings (`data-i18n`) with the chosen language. */
export async function runNotesList(
  doc: Document,
  area: { get(keys?: null): Promise<Record<string, unknown>> },
  root: Element,
  deps: NotesListDeps,
): Promise<void> {
  const language = notesListLanguage(effectiveConfig(await area.get(null)).global.language, deps.languages);
  const t = translator(language);
  doc.documentElement.lang = language;
  for (const element of doc.querySelectorAll<HTMLElement>("[data-i18n]")) {
    element.textContent = t(element.dataset.i18n as NotesListText);
  }

  const view = new NotesListView(doc, root, t, language, () => void refresh());
  async function refresh(): Promise<void> {
    view.message(t("loading"), "status");
    try {
      const entries = await area.get(null);
      view.render(await load(entries, effectiveConfig(entries), deps));
    } catch (error) {
      view.message(t("failed", { reason: messageOf(error) }), "alert");
    }
  }
  await refresh();
}
