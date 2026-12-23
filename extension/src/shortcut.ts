/**
 * What the options page says about the keyboard shortcut (K16).
 *
 * A manifest can only *suggest* a key. Chrome leaves the command unbound, without a word, when the
 * browser or another extension already uses it, and the user can change or clear it at any time.
 * The only truth is `chrome.commands.getAll()`, so the page shows that answer and never the
 * suggestion.
 */

/** The part of `chrome.commands.Command` this page reads. */
export interface AssignedCommand {
  name?: string;
  shortcut?: string;
}

/** The two commands that mount the layer: the extension's own and the toolbar button's. */
const MOUNTING_COMMANDS = ["toggle-bluepencil", "_execute_action"];

/** Chrome does not open `chrome://` links from a page, so the address is text to copy. */
const SHORTCUTS_PAGE = "chrome://extensions/shortcuts";

/** One sentence for the page; `null` means Chrome gave no answer. */
export function describeShortcut(commands: readonly AssignedCommand[] | null): string {
  if (commands === null) {
    return `The keyboard shortcut could not be read. Chrome lists it at ${SHORTCUTS_PAGE}.`;
  }
  const assigned = commands
    .filter((command) => MOUNTING_COMMANDS.includes(command.name ?? ""))
    .map((command) => command.shortcut ?? "")
    .filter((shortcut) => shortcut !== "");
  return assigned.length === 0
    ? `No keyboard shortcut is assigned. Set one at ${SHORTCUTS_PAGE}.`
    : `Keyboard shortcut: ${assigned.join(" or ")}. Change it at ${SHORTCUTS_PAGE}.`;
}
