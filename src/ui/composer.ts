/**
 * Note input popover — the composer (FR-1.3/1.4/1.5, FR-5.1/5.2, FR-9.3, FR-11.1/11.2).
 *
 * Responsibilities:
 *  - render the note form: body, topic (text/design/bug/feature), intent switch (implement is the
 *    default), a feedback-only indicator, the captured state of a design note and the quote;
 *  - never talk to the store: it receives the anchor/captured context from the layer and reports
 *    the save through `options.onSave`, which the layer answers with `{ ok }` (so a refused save
 *    — FR-2.3 — keeps the composer open and shows the reason);
 *  - own no listeners and no timers: the layer routes its delegated events into `handleKey()` and
 *    `save()`/`close()`, which keeps teardown provable (FR-12.2, NFR-2, NFR-15);
 *  - render every user value as **text** (FR-9.3): `textContent` only, no HTML anywhere.
 */

import type {
  Anchor,
  CapturedContext,
  NoteIntent,
  NotePriority,
  NoteSeverity,
  NoteType,
} from "../core/model";
import { applyTranslations, type Translate } from "../i18n";
import type { MessageKey } from "../i18n/en";

/** What the layer hands over when a click opened the composer. */
export interface ComposerTarget {
  type: NoteType;
  anchor: Anchor;
  quote?: string;
  context: CapturedContext | null;
  /** The annotated element — also the focus target when the composer closes (FR-11.2). */
  element: Element | null;
  /** Human label of the element (`describeElement`), rendered as text. */
  label: string;
}

export interface ComposerSaveInput {
  body: string;
  type: NoteType;
  intent: NoteIntent;
  /** FR-3.6: only set for `type: "bug"`; omitted for every other type. */
  severity?: NoteSeverity;
  /** FR-3.7: only set for `type: "feature"`; omitted for every other type. */
  priority?: NotePriority;
}

/** `{ ok: false }` means "the layer refused" — the composer stays open and shows `reasonKey`. */
export type ComposerSaveResult = { ok: true } | { ok: false; reasonKey?: MessageKey };

export interface ComposerOptions {
  document: Document;
  t: Translate;
  instanceId: string;
  /** Current author name (host identity or the settings field). */
  author: () => string;
  /** Feedback-only mode (FR-5.2): pre-selects `intent=feedback`. */
  feedbackOnly: () => boolean;
  onSave: (input: ComposerSaveInput) => ComposerSaveResult | Promise<ComposerSaveResult>;
  onCancel?: () => void;
  onError?: (err: unknown) => void;
}

export interface Composer {
  readonly element: HTMLElement;
  open(target: ComposerTarget): void;
  close(): void;
  isOpen(): boolean;
  /** Current form state (used by the layer to build the draft). */
  readonly type: () => NoteType;
  readonly intent: () => NoteIntent;
  readonly body: () => string;
  /** Save the current form; used by the button and by Ctrl/Cmd+Enter. */
  save(): void;
  /** Route a key event while the composer is open; `true` when it consumed the event. */
  handleKey(event: KeyboardEvent): boolean;
  /** Show a translated message inline (empty key clears it). */
  reportError(reasonKey?: MessageKey): void;
  /** Route a delegated click of the layer into the form state (topic/intent switches). */
  handleClick(event: Event): boolean;
}

/** Element factory that keeps the markup declarative and free of string HTML. */
function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className !== undefined) node.className = className;
  return node;
}

function textNode(doc: Document, tag: keyof HTMLElementTagNameMap, className: string, key: MessageKey): HTMLElement {
  const node = createEl(doc, tag, className);
  node.setAttribute("data-bp-i18n", key);
  return node;
}

/** Composer heading per note category (FR-3.2); keeps the category switch exhaustive. */
const COMPOSER_TITLE_KEYS: Record<NoteType, MessageKey> = {
  text: "composer.title.text",
  design: "composer.title.design",
  bug: "composer.title.bug",
  feature: "composer.title.feature",
};

const CAPTURED_SCHEME_KEYS = {
  dark: "composer.capturedScheme.dark",
  light: "composer.capturedScheme.light",
} as const;

type Focusable = { focus?: (options?: { preventScroll?: boolean }) => void };

interface ComposerElements {
  element: HTMLDivElement;
  title: HTMLElement;
  targetLine: HTMLElement;
  typeButtons: [NoteType, HTMLButtonElement][];
  intentButtons: [NoteIntent, HTMLButtonElement][];
  severityRow: HTMLDivElement;
  severityButtons: [NoteSeverity, HTMLButtonElement][];
  priorityRow: HTMLDivElement;
  priorityButtons: [NotePriority, HTMLButtonElement][];
  feedbackNote: HTMLElement;
  bodyInput: HTMLTextAreaElement;
  quoteLine: HTMLElement;
  anchorLine: HTMLElement;
  captured: HTMLDetailsElement;
  capturedList: HTMLElement;
  errorLine: HTMLElement;
}

interface ComposerState {
  doc: Document;
  options: ComposerOptions;
  els: ComposerElements;
  target: ComposerTarget | null;
  open: boolean;
  selectedType: NoteType;
  selectedIntent: NoteIntent;
  selectedSeverity: NoteSeverity | null;
  selectedPriority: NotePriority | null;
  previousActive: Element | null;
}

function actionButton(doc: Document, key: MessageKey, action: string): HTMLButtonElement {
  const node = textNode(doc, "button", "bp-btn", key) as HTMLButtonElement;
  node.setAttribute("type", "button");
  node.setAttribute("data-bp-action", action);
  node.setAttribute("aria-pressed", "false");
  return node;
}

/** One labelled row of toggle buttons — the topic, intent, severity and priority rows. */
function choiceRow<T extends string>(
  doc: Document,
  labelKey: MessageKey,
  prefix: string,
  entries: readonly [T, MessageKey][],
): { row: HTMLDivElement; buttons: [T, HTMLButtonElement][] } {
  const row = createEl(doc, "div", "bp-field");
  const buttons = entries.map(
    ([value, key]) => [value, actionButton(doc, key, `${prefix}-${value}`)] as [T, HTMLButtonElement],
  );
  row.append(textNode(doc, "span", "bp-hint", labelKey), ...buttons.map(([, button]) => button));
  return { row, buttons };
}

function buildElements(doc: Document, idPrefix: string): ComposerElements {
  const element = createEl(doc, "div", "bp-composer");
  element.id = idPrefix;
  element.setAttribute("data-bp-part", "composer");
  element.setAttribute("data-bp-i18n-aria", "a11y.composerLabel");
  element.setAttribute("role", "dialog");
  element.setAttribute("aria-modal", "false");
  element.hidden = true;

  const header = createEl(doc, "header", "bp-composer-head");
  const title = textNode(doc, "h2", "bp-panel-title", "composer.title.text");
  title.setAttribute("data-bp-part", "composer-title");
  const cancelButton = textNode(doc, "button", "bp-btn", "composer.cancel") as HTMLButtonElement;
  cancelButton.setAttribute("type", "button");
  cancelButton.setAttribute("data-bp-action", "composer-cancel");
  header.append(title, cancelButton);

  const meta = (part: string): HTMLElement => {
    const line = createEl(doc, "p", "bp-note-meta");
    line.setAttribute("data-bp-part", part);
    return line;
  };
  const targetLine = meta("composer-target");
  const quoteLine = meta("composer-quote");
  quoteLine.hidden = true;
  const anchorLine = meta("composer-anchor");
  anchorLine.hidden = true;

  const type = choiceRow(doc, "composer.typeLabel", "composer-type", [
    ["text", "composer.type.text"],
    ["design", "composer.type.design"],
    ["bug", "composer.type.bug"],
    ["feature", "composer.type.feature"],
  ] as const);
  const intent = choiceRow(doc, "composer.intentLabel", "composer-intent", [
    ["implement", "composer.intent.implement"],
    ["feedback", "composer.intent.feedback"],
  ] as const);
  const severity = choiceRow(doc, "composer.severityLabel", "composer-severity", [
    ["blocker", "composer.severity.blocker"],
    ["major", "composer.severity.major"],
    ["minor", "composer.severity.minor"],
  ] as const);
  const priority = choiceRow(doc, "composer.priorityLabel", "composer-priority", [
    ["high", "composer.priority.high"],
    ["medium", "composer.priority.medium"],
    ["low", "composer.priority.low"],
  ] as const);

  const feedbackNote = textNode(doc, "p", "bp-hint", "composer.feedbackOnlyActive");
  feedbackNote.setAttribute("data-bp-part", "composer-feedback-note");
  feedbackNote.hidden = true;

  const label = textNode(doc, "label", "bp-hint", "composer.bodyLabel") as HTMLLabelElement;
  label.setAttribute("for", `${idPrefix}-body`);
  const bodyInput = createEl(doc, "textarea", "bp-textarea");
  bodyInput.id = `${idPrefix}-body`;
  bodyInput.setAttribute("data-bp-part", "composer-body");
  bodyInput.setAttribute("data-bp-i18n-placeholder", "composer.bodyPlaceholder");
  bodyInput.rows = 3;

  const captured = createEl(doc, "details", "bp-details");
  captured.setAttribute("data-bp-part", "composer-captured");
  captured.hidden = true;
  const capturedList = createEl(doc, "dl", "bp-dl");
  capturedList.setAttribute("data-bp-part", "composer-captured-list");
  captured.append(textNode(doc, "summary", "bp-hint", "composer.capturedSummary"), capturedList);

  const footer = createEl(doc, "div", "bp-note-actions");
  const errorLine = createEl(doc, "p", "bp-error");
  errorLine.setAttribute("data-bp-part", "composer-error");
  errorLine.setAttribute("role", "alert");
  errorLine.hidden = true;
  const saveButton = textNode(doc, "button", "bp-btn bp-btn--primary", "composer.save") as HTMLButtonElement;
  saveButton.setAttribute("type", "button");
  saveButton.setAttribute("data-bp-action", "composer-save");
  footer.append(textNode(doc, "p", "bp-hint", "composer.saveHint"), errorLine, saveButton);

  element.append(
    header,
    targetLine,
    type.row,
    intent.row,
    severity.row,
    priority.row,
    feedbackNote,
    label,
    bodyInput,
    quoteLine,
    anchorLine,
    captured,
    footer,
  );

  return {
    element,
    title,
    targetLine,
    typeButtons: type.buttons,
    intentButtons: intent.buttons,
    severityRow: severity.row,
    severityButtons: severity.buttons,
    priorityRow: priority.row,
    priorityButtons: priority.buttons,
    feedbackNote,
    bodyInput,
    quoteLine,
    anchorLine,
    captured,
    capturedList,
    errorLine,
  };
}

/* -- rendering -------------------------------------------------------------- */

/** Human-readable target line: element label, anchor hook and quote, all as text (FR-9.3). */
function renderTarget(state: ComposerState): void {
  const { target, els, options } = state;
  if (!target) return;
  els.targetLine.textContent = `${options.t("composer.target")}: ${target.label || target.anchor.selector || ""}`;
  const anchorLabel = target.anchor.hook ?? target.anchor.selector ?? "";
  els.anchorLine.textContent = anchorLabel === "" ? "" : `${options.t("composer.anchorLabel")}: ${anchorLabel}`;
  els.anchorLine.hidden = anchorLabel === "";
  const hasQuote = target.quote !== undefined && target.quote !== "";
  els.quoteLine.textContent = hasQuote ? `${options.t("composer.quoteLabel")}: ${target.quote}` : "";
  els.quoteLine.hidden = !hasQuote;
}

function capturedRows(state: ComposerState, context: CapturedContext): [MessageKey, string][] {
  const { options } = state;
  const rows: [MessageKey, string][] = [
    ["composer.capturedTag", context.tag],
    ["composer.capturedClasses", context.classes.join(" ")],
    ["composer.capturedBox", `${context.box.w} × ${context.box.h} at ${context.box.x}, ${context.box.y}`],
    ["composer.capturedScheme", options.t(CAPTURED_SCHEME_KEYS[context.scheme])],
    ["composer.capturedViewport", `${context.viewport.w} × ${context.viewport.h}`],
  ];
  if (context.buildRef !== undefined && context.buildRef !== "") {
    rows.push(["composer.capturedBuild", context.buildRef]);
  }
  const styles = Object.entries(context.styles)
    .filter(([, value]) => value !== "")
    .map(([name, value]) => `${name}: ${value}`)
    .join("; ");
  if (styles !== "") rows.push(["composer.capturedStyles", styles]);
  return rows;
}

function renderCaptured(state: ComposerState): void {
  const { target, els } = state;
  const context = target?.context ?? null;
  els.capturedList.textContent = "";
  if (context === null) {
    els.captured.hidden = true;
    return;
  }
  for (const [key, value] of capturedRows(state, context)) {
    const dd = createEl(state.doc, "dd", "bp-dd");
    dd.textContent = value === "" ? "–" : value;
    els.capturedList.append(textNode(state.doc, "dt", "bp-dt", key), dd);
  }
  els.captured.hidden = false;
}

function setButtonPressed(button: HTMLButtonElement, active: boolean): void {
  button.setAttribute("aria-pressed", active ? "true" : "false");
  button.classList.toggle("is-active", active);
}

function renderForm(state: ComposerState): void {
  const { els, options, selectedType } = state;
  els.title.setAttribute("data-bp-i18n", COMPOSER_TITLE_KEYS[selectedType]);
  for (const [value, button] of els.typeButtons) setButtonPressed(button, selectedType === value);
  for (const [value, button] of els.intentButtons) setButtonPressed(button, state.selectedIntent === value);
  els.severityRow.hidden = selectedType !== "bug";
  for (const [value, button] of els.severityButtons) setButtonPressed(button, state.selectedSeverity === value);
  els.priorityRow.hidden = selectedType !== "feature";
  for (const [value, button] of els.priorityButtons) setButtonPressed(button, state.selectedPriority === value);
  els.feedbackNote.hidden = !options.feedbackOnly();
  applyTranslations(els.element, options.t);
}

/** Focus target of the composer: the annotated element first, then whatever was focused. */
function restoreFocus(state: ComposerState): void {
  const candidates = [state.target?.element, state.previousActive].filter(
    (candidate): candidate is Element => candidate != null && candidate.isConnected,
  );
  for (const candidate of candidates) {
    const focusable = candidate as Focusable;
    if (typeof focusable.focus !== "function") continue;
    try {
      focusable.focus({ preventScroll: true });
      return;
    } catch {
      // Focus is best-effort: a non-focusable host element must never break the layer.
    }
  }
}

function reportError(state: ComposerState, reasonKey?: MessageKey): void {
  const { errorLine } = state.els;
  errorLine.textContent = reasonKey === undefined ? "" : state.options.t(reasonKey);
  errorLine.hidden = reasonKey === undefined;
}

/* -- selection and event routing -------------------------------------------- */

function renderAfterSelection(state: ComposerState): void {
  // FR-3.6/3.7: severity belongs to a bug, priority to a feature — leaving a topic clears its value.
  if (state.selectedType !== "bug") state.selectedSeverity = null;
  if (state.selectedType !== "feature") state.selectedPriority = null;
  renderForm(state);
}

function applyAction(state: ComposerState, action: string): boolean {
  const [kind, value] = action.split("-").slice(1);
  if (value === undefined) return false;
  if (kind === "type") state.selectedType = value as NoteType;
  else if (kind === "intent") state.selectedIntent = value as NoteIntent;
  else if (kind === "severity") state.selectedSeverity = value as NoteSeverity;
  else if (kind === "priority") state.selectedPriority = value as NotePriority;
  else return false;
  renderAfterSelection(state);
  return true;
}

function actionFromEvent(event: Event): string | null {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  const node = path.find((entry) => entry instanceof Element && entry.hasAttribute("data-bp-action"));
  if (!(node instanceof Element)) return null;
  return node.getAttribute("data-bp-action");
}

function syncPressedFromEvent(state: ComposerState, event: Event): boolean {
  const action = actionFromEvent(event);
  return action !== null && applyAction(state, action);
}

/* -- public actions --------------------------------------------------------- */

function closeComposer(state: ComposerState): void {
  if (!state.open) return;
  state.open = false;
  state.els.element.hidden = true;
  state.els.bodyInput.value = "";
  reportError(state, undefined);
  state.target = null;
  state.selectedSeverity = null;
  state.selectedPriority = null;
  restoreFocus(state);
}

function buildSaveInput(state: ComposerState, body: string): ComposerSaveInput {
  const input: ComposerSaveInput = { body, type: state.selectedType, intent: state.selectedIntent };
  if (state.selectedType === "bug" && state.selectedSeverity !== null) input.severity = state.selectedSeverity;
  if (state.selectedType === "feature" && state.selectedPriority !== null) input.priority = state.selectedPriority;
  return input;
}

function settleSave(state: ComposerState, settled: ComposerSaveResult): void {
  if (settled.ok) {
    closeComposer(state);
    return;
  }
  reportError(state, settled.reasonKey ?? "composer.error.save");
}

function failSave(state: ComposerState, error: unknown): void {
  reportError(state, "composer.error.save");
  state.options.onError?.(error);
}

function saveComposer(state: ComposerState): void {
  if (!state.open) return;
  const body = state.els.bodyInput.value.trim();
  if (body === "") {
    reportError(state, "composer.error.empty");
    return;
  }
  let result: ComposerSaveResult | Promise<ComposerSaveResult>;
  try {
    result = state.options.onSave(buildSaveInput(state, body));
  } catch (error) {
    failSave(state, error);
    return;
  }
  void Promise.resolve(result).then(
    (settled) => settleSave(state, settled),
    (error: unknown) => failSave(state, error),
  );
}

function openComposer(state: ComposerState, next: ComposerTarget): void {
  const active = state.doc.activeElement;
  state.previousActive = active instanceof Element ? active : null;
  state.target = next;
  state.selectedType = next.type;
  state.selectedIntent = state.options.feedbackOnly() ? "feedback" : "implement";
  state.selectedSeverity = null;
  state.selectedPriority = null;
  state.els.bodyInput.value = "";
  reportError(state, undefined);
  renderTarget(state);
  renderCaptured(state);
  renderForm(state);
  state.open = true;
  state.els.element.hidden = false;
  const bodyInput = state.els.bodyInput;
  if (typeof bodyInput.focus === "function") bodyInput.focus({ preventScroll: true });
}

/**
 * Keyboard handling while the composer is open (FR-11.2):
 * `Esc` cancels and returns focus to the trigger, `Ctrl/Cmd + Enter` saves.
 */
function handleComposerKey(state: ComposerState, event: KeyboardEvent): boolean {
  if (!state.open) return false;
  if (event.key === "Escape") {
    const cancelled = state.target;
    closeComposer(state);
    state.options.onCancel?.();
    if (cancelled !== null) restoreFocus(state);
    return true;
  }
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    saveComposer(state);
    return true;
  }
  return false;
}

export function createComposer(options: ComposerOptions): Composer {
  const state: ComposerState = {
    doc: options.document,
    options,
    els: buildElements(options.document, `bp-${options.instanceId}-composer`),
    target: null,
    open: false,
    selectedType: "text",
    selectedIntent: "implement",
    selectedSeverity: null,
    selectedPriority: null,
    previousActive: null,
  };

  return {
    element: state.els.element,
    type: () => state.selectedType,
    intent: () => state.selectedIntent,
    body: () => state.els.bodyInput.value,
    isOpen: () => state.open,
    open: (next) => openComposer(state, next),
    close: () => closeComposer(state),
    save: () => saveComposer(state),
    reportError: (reasonKey) => reportError(state, reasonKey),
    handleKey: (event) => handleComposerKey(state, event),
    handleClick: (event) => syncPressedFromEvent(state, event),
  };
}
