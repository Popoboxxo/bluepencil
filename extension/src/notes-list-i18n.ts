/** The texts of the all-notes list. They ship with the review page only, not with the layer. */
const en = {
  title: "All notes",
  lede: "Every note the extension can reach: those stored in this browser and those on every hub a profile uses. This list is read-only.",
  loading: "Reading the notes…",
  reload: "Reload",
  group: "Group by",
  site: "Site",
  page: "Page",
  label: "Session label",
  status: "Status",
  all: "All",
  noSite: "Without a site",
  noPage: "Without a page",
  noLabel: "Without a label",
  open: "Open",
  done: "Done",
  needs_decision: "Decision needed",
  text: "Text",
  design: "Design",
  bug: "Bug",
  feature: "Feature",
  hub: "Hub",
  browser: "This browser",
  shown: "{shown} of {total} notes",
  replies: "Replies ({count})",
  empty: "There are no notes yet.",
  noMatch: "No note matches the filters.",
  unreadable: "{count} entries could not be read.",
  hubFailed: "The notes of the hub {hub} are missing from this list: {reason}",
  sameId: "several stored connections have the same id, so none of them is contacted. Delete them in the options and add them again.",
  notReachable:
    "The selected storage mode keeps notes inside the page or the tab. They cannot be listed here; open the page itself to read them.",
  failed: "The notes could not be read: {reason}",
};

export type NotesListText = keyof typeof en;

export const NOTES_LIST_STRINGS: Record<"en" | "de", Record<NotesListText, string>> = {
  en,
  de: {
    title: "Alle Notizen",
    lede: "Alle Notizen, die die Erweiterung erreicht: die in diesem Browser gespeicherten und die auf jedem Hub, den ein Profil verwendet. Diese Liste ist nur zum Lesen.",
    loading: "Notizen werden gelesen…",
    reload: "Neu laden",
    group: "Gruppieren nach",
    site: "Website",
    page: "Seite",
    label: "Etikett",
    status: "Status",
    all: "Alle",
    noSite: "Ohne Website",
    noPage: "Ohne Seite",
    noLabel: "Ohne Etikett",
    open: "Offen",
    done: "Erledigt",
    needs_decision: "Entscheidung nötig",
    text: "Text",
    design: "Design",
    bug: "Bug",
    feature: "Feature",
    hub: "Hub",
    browser: "Dieser Browser",
    shown: "{shown} von {total} Notizen",
    replies: "Antworten ({count})",
    empty: "Es gibt noch keine Notizen.",
    noMatch: "Keine Notiz passt zu den Filtern.",
    unreadable: "{count} Einträge konnten nicht gelesen werden.",
    hubFailed: "In dieser Liste fehlen die Notizen vom Hub {hub}: {reason}",
    sameId: "mehrere gespeicherte Verbindungen haben dieselbe ID, deshalb wird keine davon verwendet. Lösche sie in den Optionen und lege sie neu an.",
    notReachable:
      "Die gewählte Speicherart hält Notizen in der Seite oder im Tab. Sie lassen sich hier nicht auflisten; öffne dafür die Seite selbst.",
    failed: "Die Notizen konnten nicht gelesen werden: {reason}",
  },
};

export type NotesListLanguage = keyof typeof NOTES_LIST_STRINGS;

/** The language set in the options; `auto` takes the browser's first language that exists here. */
export function notesListLanguage(setting: "auto" | "en" | "de", languages: readonly string[]): NotesListLanguage {
  if (setting !== "auto") return setting;
  return languages[0]?.toLowerCase().startsWith("de") ? "de" : "en";
}
