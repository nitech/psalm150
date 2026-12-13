import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getVersion } from "@tauri-apps/api/app";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  api,
  type AppConfig,
  type DuplicateCandidate,
  type DuplicateGroup,
  SIMULATED_DISPLAY_ID,
  type DisplayInfo,
  type DisplaysChanged,
  type ImportProgress,
  type ImportReport,
  type LibraryStatus,
  type LyricLine,
  type ProjectionState,
  type ProjectionSnapshot,
  type RecoveryItem,
  type RemoteProject,
  type RemoteStatus,
  type ServerLibraryConfig,
  type ServerRoom,
  type ServerSong,
  type ServerSongsChanged,
  type SetSyncReport,
  type ServerSyncProgress,
  type Setlist,
  type SongDetail,
  type SongRow,
  type UpdateInfo,
  type VsbSyncConfig,
  type VsbSyncFinished,
  type VsbSyncProgress,
  type WebSearchCandidate,
} from "../api";
import { icon } from "../icons";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  actionForCombo,
  comboFromEvent,
  formatCombo,
  hasCommandModifier,
  resolveShortcuts,
  shortcutProblem,
  VIEW_SHORTCUTS,
  type ShortcutAction,
  type ShortcutMap,
} from "../shortcuts";
import { applyKey, keyTokenAt, matchingKeys, parseSearch, type KeyToken } from "../search-query";
import {
  applyPendingEditsToLineText,
  collectLineEdits,
  hasPendingEdits,
  lineIsBlank,
  type PendingEdits,
} from "../adhoc-edit";
import {
  buildPerformanceSections,
  stanzaBlockKey,
  sourceLineKey,
} from "../performance-sections";
import {
  activeStanzaIndex,
  buildPreviewStanzaBlocksFromSections,
  buildStanzaMarkers,
  type PreviewStanzaBlock,
} from "../stanza-markers";
import {
  parseSongSort,
  sortSongs,
  toggleSongSort,
  type SongSort,
  type SongSortColumn,
} from "../song-sort";
import { Psa150Element } from "./base";
import {
  keySteps,
  matchChords,
  parseLyric,
  type ChordMatch,
  type KeyChoice,
} from "../../../shared/chord-match";
import { StanzaNumberInput } from "../stanza-number-input";
import {
  projectionStructureSignature,
  shouldAcceptProjectionSnapshot,
  shouldResetStanzaSequence,
} from "../projection-snapshot";
import type { SelectOption } from "./select";
import "./select";
import "./modal";
import "./song-list";
import { isWebResultId, webResultId, webResultIndex } from "./song-list-ids";
import { NO_ONLINE_SEARCH, ONLINE_SEARCH_MIN_CHARS, onlineSearchAfter, type OnlineSearch } from "../online-search";
import "./song-editor";
import type { Psa150SongEditor } from "./song-editor";
import { chordSegments, lineHasChords } from "../chord-line";
import { desktopRecordings, installSongModules } from "../song-host";
import { BRAND_MARK } from "../../../shared/brand.ts";
import { NEW_SONG_TEMPLATE } from "../../../shared/songs/chord-editor.ts";
import { copyText, readPreference, writePreference } from "../../../shared/songs/format.ts";
import { canRecord, mountSongMedia, type SongMedia } from "../../../shared/songs/song-media.ts";
import { openSongHistory } from "../../../shared/songs/song-history.ts";
import { barActions, bindBarActions, reopenMenu } from "../../../shared/songs/bar-menu.ts";
import { songBarActions, type SongActionState } from "../../../shared/songs/song-actions.ts";
import { closeChordDock } from "../../../shared/songs/chord-viewer.ts";
import { prepareSong, songText } from "../../../shared/songs/song-preview.ts";
import { transposeChord } from "../../../shared/songs/chordpro.ts";
import type { ToastOptions } from "../../../shared/songs/host.ts";

/** What the song editor is doing: changing a song, writing a new one, or checking one found online. */
type EditorKind = "edit" | "new" | "web";
/** The shared modules are set up once for the window. */
let songModulesInstalled = false;
/** What the browse pane lists: search results, or one of the toolbar views. */
type BrowseMode = "search" | "history" | "favorites" | "setlist";
/** The Settings check of the typed server URL. */
type ServerProbeState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; desktopSignIn: boolean; initialized: boolean }
  | { status: "error"; message: string };
type ToastTone = "info" | "success" | "error";
type SettingsSectionId =
  | "library"
  | "server"
  | "vsb"
  | "projection"
  | "search"
  | "remote"
  | "reports"
  | "shortcuts";

const SETTINGS_SECTIONS: ReadonlyArray<{
  id: SettingsSectionId;
  label: string;
  icon: string;
  keywords: string;
}> = [
  { id: "library", label: "Library", icon: "♫", keywords: "songs folder chordpro import mdb rescan duplicates numbers" },
  { id: "server", label: "Church server", icon: "↗", keywords: "server url token sync download offline cache church room name flower join share remote control phone" },
  { id: "vsb", label: "Visual Song Book", icon: "⇄", keywords: "vsb visual song book mdb access database sync synchronize two-way backup" },
  { id: "projection", label: "Projection", icon: "▣", keywords: "congregation audience stage monitor display projector auto select new connected chords read only editing footer text size song number key stanza counter" },
  { id: "search", label: "Search", icon: "⌕", keywords: "web internet online local songs match" },
  { id: "remote", label: "Phone remote", icon: "◌", keywords: "phone remote wifi network tailscale pin slides" },
  { id: "reports", label: "Reports", icon: "▤", keywords: "print songbook ccli csv export" },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: "⌘", keywords: "keys keyboard hotkeys shortcuts alt ctrl enter arrows stanzas blank projection setlist favourite search" },
];

/** The projected footer's sizes, in percent of the screen's height. */
const FOOTER_SIZES = [
  { value: 2.5, label: "Small" },
  { value: 4, label: "Medium" },
  { value: 5.5, label: "Large" },
  { value: 7, label: "Extra large" },
];

const BROWSE_TITLES: Record<Exclude<BrowseMode, "search">, string> = {
  history: "History",
  favorites: "Favourites",
  setlist: "Setlist",
};

const BROWSE_PANE_WIDTH_KEY = "psa150-browse-pane-width";
const BROWSE_PANE_MIN = 280;
const BROWSE_PANE_MAX = 720;
const BROWSE_PANE_DEFAULT = 340;
/** Wait after typing in the server URL field before checking it. */
const SERVER_PROBE_DELAY_MS = 450;
const SONG_SORT_KEY = "psa150-song-sort";
const CURRENT_SETLIST_KEY = "psa150-current-setlist";
/** "off" turns the 1–9 stanza keys off (WCAG 2.1.4: single-key shortcuts can be turned off). */
const STANZA_NUMBER_KEYS_KEY = "psa150-stanza-number-keys";
/** Arrow-key step for the song list splitter (Shift: larger). */
const BROWSE_PANE_STEP = 16;
const BROWSE_PANE_STEP_LARGE = 64;

/**
 * Root component for the main window. Owns all application state and IPC
 * orchestration, and composes the presentational components (`psa150-song-list`,
 * `psa150-modal`).
 */
export class Psa150App extends Psa150Element {
  static properties = {
    songs: { state: true },
    currentSong: { state: true },
    currentFilename: { state: true },
    projection: { state: true },
    libraryStatus: { state: true },
    browseMode: { state: true },
    currentSetlist: { state: true },
    projectToStage: { state: true },
    footerSize: { state: true },
    readOnly: { state: true },
    serverLibrary: { state: true },
    lastLocalSongsFolder: { state: true },
    serverUrl: { state: true },
    serverToken: { state: true },
    serverSyncing: { state: true },
    serverProbe: { state: true },
    serverSignInWaiting: { state: true },
    serverSyncProgress: { state: true },
    webSearchEnabled: { state: true },
    displays: { state: true },
    audienceMonitor: { state: true },
    autoSelectDisplay: { state: true },
    stageMonitor: { state: true },
    keys: { state: true },
    query: { state: true },
    keyToken: { state: true },
    keyMenuIndex: { state: true },
    setlists: { state: true },
    favoriteFiles: { state: true },
    shortcuts: { state: true },
    recordingShortcut: { state: true },
    shortcutError: { state: true },
    setlistMenuOpen: { state: true },
    newSetlistName: { state: true },
    vsbSync: { state: true },
    serverRemoteEnabled: { state: true },
    serverRoomSharing: { state: true },
    serverRoom: { state: true },
    readyUpdate: { state: true },
    roomNameDraft: { state: true },
    roomRenaming: { state: true },
    vsbProgress: { state: true },
    vsbSyncing: { state: true },
    editorSource: { state: true },
    editorKind: { state: true },
    editorNote: { state: true },
    editorBusy: { state: true },
    editorError: { state: true },
    showChords: { state: true },
    viewTranspose: { state: true },
    serverSong: { state: true },
    hasRecordings: { state: true },
    toastAction: { state: true },
    pendingSetlistSong: { state: true },
    appVersion: { state: true },
    settingsOpen: { state: true },
    activeSettingsSection: { state: true },
    settingsQuery: { state: true },
    editOpen: { state: true },
    importOpen: { state: true },
    importCurrent: { state: true },
    importTotal: { state: true },
    importSong: { state: true },
    importReportOpen: { state: true },
    chordsOpen: { state: true },
    chordsQuery: { state: true },
    chordsSearching: { state: true },
    chordsFound: { state: true },
    chordsChosen: { state: true },
    chordsKeyChoice: { state: true },
    chordsSaving: { state: true },
    importReport: { state: true },
    toastMsg: { state: true },
    toastTone: { state: true },
    toastVisible: { state: true },
    liveStatus: { state: true },
    liveAlert: { state: true },
    stanzaNumberKeys: { state: true },
    windowMaximized: { state: true },
    windowFullscreen: { state: true },
    projecting: { state: true },
    browsePaneWidth: { state: true },
    webResults: { state: true },
    onlineSearch: { state: true },
    adhocEditingBlockKey: { state: true },
    adhocPendingEdits: { state: true },
    showSongNumbers: { state: true },
    songSort: { state: true },
    remoteStatus: { state: true },
    activeProjectionTitle: { state: true },
    duplicatesOpen: { state: true },
    duplicateGroups: { state: true },
    duplicateGroupId: { state: true },
    duplicateLeft: { state: true },
    duplicateRight: { state: true },
    includeReviewedDuplicates: { state: true },
    recoveryItems: { state: true },
    duplicatesStale: { state: true },
  };

  declare songs: SongRow[];
  declare currentSong: SongDetail | null;
  declare currentFilename: string | null;
  declare projection: ProjectionState | null;
  declare libraryStatus: LibraryStatus | null;
  declare browseMode: BrowseMode;
  declare currentSetlist: Setlist | null;
  declare projectToStage: boolean;
  /** The projected footer's text, in percent of the screen's height (the library's theme). */
  declare footerSize: number;
  declare readOnly: boolean;
  declare serverLibrary: ServerLibraryConfig | null;
  declare lastLocalSongsFolder: string | null;
  declare serverUrl: string;
  declare serverToken: string;
  declare serverSyncing: boolean;
  declare serverProbe: ServerProbeState;
  declare serverSignInWaiting: boolean;
  declare serverSyncProgress: ServerSyncProgress | null;
  declare webSearchEnabled: boolean;
  declare displays: DisplayInfo[];
  declare audienceMonitor: string;
  declare autoSelectDisplay: boolean;
  declare stageMonitor: string;
  declare keys: string[];
  declare query: string;
  /** The `#…` word being typed in the search field, while it can become a key. */
  declare keyToken: KeyToken | null;
  declare keyMenuIndex: number;
  declare setlists: Setlist[];
  /** Filenames marked as favourites, for the star on the song title row. */
  declare favoriteFiles: Set<string>;
  declare shortcuts: ShortcutMap;
  /** Settings row waiting for a new key combination. */
  declare recordingShortcut: ShortcutAction | null;
  declare shortcutError: string | null;
  declare setlistMenuOpen: boolean;
  declare newSetlistName: string;
  declare vsbSync: VsbSyncConfig | null;
  declare serverRemoteEnabled: boolean;
  declare serverRoomSharing: boolean;
  /** This PC's room on the song server, when connected to one. */
  declare serverRoom: ServerRoom | null;
  declare readyUpdate: UpdateInfo | null;
  declare roomNameDraft: string;
  declare roomRenaming: boolean;
  declare vsbProgress: VsbSyncProgress | null;
  declare vsbSyncing: boolean;
  /** The song editor (shared with the song server's web client) is open while `editOpen`. */
  declare editorSource: string;
  declare editorKind: EditorKind;
  declare editorNote: TemplateResult | null;
  declare editorBusy: boolean;
  declare editorError: string;
  /** Chords over the words in the song pane, each a button that shows how to play it. */
  declare showChords: boolean;
  /** Transposing the chords of a song that is not on screen: only what this view shows. */
  declare viewTranspose: number;
  /** The selected song on the song server, for its recordings; null outside a server library. */
  declare serverSong: ServerSong | null;
  declare hasRecordings: boolean;
  /** A button in the toast, such as Undo. */
  declare toastAction: { label: string; run: () => void } | null;
  /** + on a song with no active set: the song goes in the set chosen next. */
  declare pendingSetlistSong: string | null;
  /** This app's version, as the release stamped it (shown in Settings and on the logo). */
  declare appVersion: string;
  declare settingsOpen: boolean;
  declare activeSettingsSection: SettingsSectionId;
  declare settingsQuery: string;
  declare editOpen: boolean;
  declare importOpen: boolean;
  declare importCurrent: number;
  declare importTotal: number;
  declare importSong: string;
  declare importReportOpen: boolean;
  /** Chords from the web: the dialog, its search and the versions found. */
  declare chordsOpen: boolean;
  declare chordsQuery: string;
  declare chordsSearching: boolean;
  declare chordsFound: { candidate: WebSearchCandidate; match: ChordMatch }[] | null;
  declare chordsChosen: number;
  declare chordsKeyChoice: KeyChoice;
  declare chordsSaving: boolean;
  declare importReport: ImportReport | null;
  declare toastMsg: string;
  declare toastTone: ToastTone;
  declare toastVisible: boolean;
  /** Screen-reader copies of toasts (polite / assertive live regions). */
  declare liveStatus: string;
  declare liveAlert: string;
  /** Number keys 1–9 jump to a stanza while projecting. */
  declare stanzaNumberKeys: boolean;
  declare windowMaximized: boolean;
  declare windowFullscreen: boolean;
  declare projecting: boolean;
  declare browsePaneWidth: number;
  declare webResults: WebSearchCandidate[];
  declare onlineSearch: OnlineSearch;
  declare adhocEditingBlockKey: string | null;
  declare adhocPendingEdits: PendingEdits;
  declare showSongNumbers: boolean;
  declare songSort: SongSort;
  declare remoteStatus: RemoteStatus | null;
  declare activeProjectionTitle: string | null;
  declare duplicatesOpen: boolean;
  declare duplicateGroups: DuplicateGroup[];
  declare duplicateGroupId: string | null;
  declare duplicateLeft: string | null;
  declare duplicateRight: string | null;
  declare includeReviewedDuplicates: boolean;
  declare recoveryItems: RecoveryItem[];
  declare duplicatesStale: boolean;

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  /** The pointer or focus is on the toast: keep it up. */
  private toastHeld = false;
  private webSearchGeneration = 0;
  private unlistenImport: UnlistenFn | null = null;
  private unlistenServerSync: UnlistenFn | null = null;
  private serverProbeTimer: ReturnType<typeof setTimeout> | null = null;
  private serverProbeGeneration = 0;
  private unlistenLibrary: UnlistenFn | null = null;
  private unlistenProjection: UnlistenFn | null = null;
  private unlistenProjectionClosed: UnlistenFn | null = null;
  private unlistenDisplays: UnlistenFn | null = null;
  private unlistenProjectionEscaped: UnlistenFn | null = null;
  private unlistenExternalLibrary: UnlistenFn | null = null;
  private unlistenWindowResize: UnlistenFn | null = null;
  private unlistenVsbProgress: UnlistenFn | null = null;
  private unlistenVsbFinished: UnlistenFn | null = null;
  private unlistenSetlistsChanged: UnlistenFn | null = null;
  private unlistenServerSongs: UnlistenFn | null = null;
  private unlistenRemoteProject: UnlistenFn | null = null;
  private unlistenServerRoom: UnlistenFn | null = null;
  private unlistenUpdateReady: UnlistenFn | null = null;
  private importBusy = false;
  private keysLoaded = false;
  private songsRefreshGeneration = 0;
  /** The current mouse press on the search field is what focuses it. */
  private searchClickFocuses = false;
  private splitterDragging = false;
  private sortedSongsCache: { songs: SongRow[]; sort: SongSort; sorted: SongRow[] } | null = null;
  private stanzaNumberInput = new StanzaNumberInput();
  private projectionRevision = -1;
  private projectionSessionId: string | null = null;
  private projectionStructure = "";
  private selectionGeneration = 0;
  private activeSelectionId: string | null = null;
  /** The recordings and video pills under the song's title (shared song-media). */
  private songMedia: SongMedia | null = null;
  private songMediaKey = "";
  private mediaHolder = Object.assign(document.createElement("div"), { className: "song-media", hidden: true });
  /**
   * How to play a chord clicked in the song (the shared chord viewer): beside
   * the words when the song pane is wide, under them otherwise. Kept across
   * redraws like the media.
   */
  private chordDock = Object.assign(document.createElement("aside"), { className: "chord-dock", hidden: true });
  /** The song toolbar's HTML for the state it was drawn for (see renderSongActions). */
  private songBar = { key: "", html: "" };
  private unbindSongBar: (() => void) | null = null;

  constructor() {
    super();
    this.songs = [];
    this.currentSong = null;
    this.currentFilename = null;
    this.projection = null;
    this.libraryStatus = null;
    this.browseMode = "search";
    this.currentSetlist = null;
    this.projectToStage = false;
    this.footerSize = 4;
    this.readOnly = false;
    this.serverLibrary = null;
    this.lastLocalSongsFolder = null;
    this.serverUrl = "";
    this.serverToken = "";
    this.serverSyncing = false;
    this.serverProbe = { status: "idle" };
    this.serverSignInWaiting = false;
    this.serverSyncProgress = null;
    this.webSearchEnabled = true;
    this.displays = [];
    this.audienceMonitor = "";
    this.autoSelectDisplay = true;
    this.stageMonitor = "";
    this.keys = [];
    this.query = "";
    this.keyToken = null;
    this.keyMenuIndex = 0;
    this.setlists = [];
    this.favoriteFiles = new Set();
    this.shortcuts = { ...DEFAULT_SHORTCUTS };
    this.recordingShortcut = null;
    this.shortcutError = null;
    this.setlistMenuOpen = false;
    this.newSetlistName = "";
    this.vsbSync = null;
    this.serverRemoteEnabled = true;
    this.serverRoomSharing = true;
    this.serverRoom = null;
    this.readyUpdate = null;
    this.roomNameDraft = "";
    this.roomRenaming = false;
    this.vsbProgress = null;
    this.vsbSyncing = false;
    this.editorSource = "";
    this.editorKind = "edit";
    this.editorNote = null;
    this.editorBusy = false;
    this.editorError = "";
    this.showChords = readPreference("console-chords") === "on";
    this.viewTranspose = 0;
    this.serverSong = null;
    this.hasRecordings = true;
    this.toastAction = null;
    this.pendingSetlistSong = null;
    this.appVersion = "";
    this.settingsOpen = false;
    this.activeSettingsSection = "library";
    this.settingsQuery = "";
    this.editOpen = false;
    this.importOpen = false;
    this.importCurrent = 0;
    this.importTotal = 0;
    this.importSong = "";
    this.importReportOpen = false;
    this.chordsOpen = false;
    this.chordsQuery = "";
    this.chordsSearching = false;
    this.chordsFound = null;
    this.chordsChosen = 0;
    this.chordsKeyChoice = "song";
    this.chordsSaving = false;
    this.importReport = null;
    this.toastMsg = "";
    this.toastTone = "info";
    this.toastVisible = false;
    this.liveStatus = "";
    this.liveAlert = "";
    this.stanzaNumberKeys = readLocal(STANZA_NUMBER_KEYS_KEY) !== "off";
    this.windowMaximized = false;
    this.windowFullscreen = false;
    this.projecting = false;
    const savedWidth = localStorage.getItem(BROWSE_PANE_WIDTH_KEY);
    const parsed = savedWidth ? Number.parseInt(savedWidth, 10) : Number.NaN;
    this.browsePaneWidth =
      Number.isFinite(parsed) && parsed >= BROWSE_PANE_MIN ? parsed : BROWSE_PANE_DEFAULT;
    this.webResults = [];
    this.onlineSearch = NO_ONLINE_SEARCH;
    this.adhocEditingBlockKey = null;
    this.adhocPendingEdits = new Map();
    this.showSongNumbers = true;
    this.songSort = parseSongSort(localStorage.getItem(SONG_SORT_KEY));
    this.remoteStatus = null;
    this.activeProjectionTitle = null;
    this.duplicatesOpen = false;
    this.duplicateGroups = [];
    this.duplicateGroupId = null;
    this.duplicateLeft = null;
    this.duplicateRight = null;
    this.includeReviewedDuplicates = false;
    this.recoveryItems = [];
    this.duplicatesStale = false;
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("keydown", this.onRecordShortcutKeydown, true);
    window.addEventListener("keydown", this.onGlobalKeydown);
    window.addEventListener("blur", this.stanzaNumberInput.reset);
    window.addEventListener("focusin", this.stanzaNumberInput.reset);
    window.addEventListener("pointerdown", this.stanzaNumberInput.reset);
    document.addEventListener("pointerdown", this.onDocumentPointerDown);
    if (!songModulesInstalled) {
      songModulesInstalled = true;
      installSongModules((message, options) => this.showSongToast(message, options));
    }
    void getCurrentWebviewWindow().setFocus();
    void this.initWindowChrome();
    void this.init();
  }

  private async initWindowChrome() {
    const win = getCurrentWebviewWindow();
    try {
      await this.readWindowState();
      this.unlistenWindowResize = await win.onResized(() => this.readWindowState());
    } catch (err) {
      console.error(err);
    }
  }

  private onTitlebarDblClick = async (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest(".app-no-drag")) return;
    await this.toggleWindowMaximize();
  };

  private async minimizeWindow() {
    await getCurrentWebviewWindow().minimize();
  }

  private async readWindowState() {
    const win = getCurrentWebviewWindow();
    this.windowFullscreen = await win.isFullscreen();
    this.windowMaximized = await win.isMaximized();
  }

  /** In full screen the button leaves it for a maximized window. */
  private async toggleWindowMaximize() {
    const win = getCurrentWebviewWindow();
    if (await win.isFullscreen()) {
      await win.setFullscreen(false);
      await win.maximize();
    } else {
      await win.toggleMaximize();
    }
    await this.readWindowState();
  }

  /** F11 (and Ctrl+Cmd+F on macOS) switch full screen on and off. */
  private async toggleFullscreen() {
    const win = getCurrentWebviewWindow();
    await win.setFullscreen(!(await win.isFullscreen()));
    await this.readWindowState();
  }

  private async closeWindow() {
    await getCurrentWebviewWindow().close();
  }

  private async init() {
    void getVersion().then((version) => { this.appVersion = version; }).catch(() => undefined);
    try {
      this.unlistenLibrary = await listen("library-changed", async () => {
        this.keysLoaded = false;
        await this.refreshLibraryStatus();
        await this.refreshSetlists();
        await this.refreshFavorites();
        await this.refreshSongs();
      });
      this.unlistenExternalLibrary = await listen("library-external-changed", () => {
        if (this.duplicatesOpen) this.duplicatesStale = true;
      });
      this.unlistenProjection = await listen<ProjectionSnapshot>("projection-updated", (event) => {
        this.applyProjectionSnapshot(event.payload);
      });
      // A display connected or removed: fresh lists, and a word when the new
      // one now shows the words.
      this.unlistenDisplays = await listen<DisplaysChanged>("displays-changed", (event) => {
        const change = event.payload;
        this.displays = change.displays;
        this.audienceMonitor = change.audienceMonitor ?? "";
        this.stageMonitor = change.stageMonitor ?? "";
        if (change.selected) this.showToast(`Congregation display: ${change.selected}`);
      });
      this.unlistenProjectionClosed = await listen("projection-closed", () => {
        this.stanzaNumberInput.reset();
        this.projecting = false;
      });
      this.unlistenProjectionEscaped = await listen("projection-escaped", () => {
        void this.startFreshSearch();
      });
      this.unlistenVsbProgress = await listen<VsbSyncProgress>("vsb-sync-progress", (event) => {
        this.vsbSyncing = true;
        this.vsbProgress = event.payload;
      });
      this.unlistenVsbFinished = await listen<VsbSyncFinished>("vsb-sync-finished", (event) => {
        void this.onVsbSyncFinished(event.payload);
      });
      this.unlistenSetlistsChanged = await listen<SetSyncReport>("setlists-changed", (event) => {
        void this.onSetlistsChanged(event.payload);
      });
      this.unlistenServerSongs = await listen<ServerSongsChanged>("server-songs-changed", (event) => {
        void this.onServerSongsChanged(event.payload);
      });
      this.unlistenRemoteProject = await listen<RemoteProject>("remote-project", (event) => {
        void this.onRemoteProject(event.payload);
      });
      this.unlistenServerRoom = await listen<ServerRoom | null>("server-room", (event) => {
        this.setServerRoom(event.payload);
      });
      void this.refreshServerRoom();
      // null: the held update no longer suits the connected song server.
      this.unlistenUpdateReady = await listen<UpdateInfo | null>("update-ready", (event) => {
        if (event.payload) this.setReadyUpdate(event.payload);
        else this.readyUpdate = null;
      });
      void api.getReadyUpdate().then((update) => update && this.setReadyUpdate(update));
      this.applyProjectionSnapshot(await api.getProjectionSnapshot());
      this.shortcuts = resolveShortcuts(await api.getShortcuts().catch(() => null));
    } catch (err) {
      console.error(err);
    }
    await this.bootstrapLibrary();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.onRecordShortcutKeydown, true);
    window.removeEventListener("keydown", this.onGlobalKeydown);
    this.unbindSongBar?.();
    window.removeEventListener("blur", this.stanzaNumberInput.reset);
    window.removeEventListener("focusin", this.stanzaNumberInput.reset);
    window.removeEventListener("pointerdown", this.stanzaNumberInput.reset);
    this.stanzaNumberInput.reset();
    this.unlistenLibrary?.();
    this.unlistenProjection?.();
    this.unlistenProjectionClosed?.();
    this.unlistenDisplays?.();
    this.unlistenProjectionEscaped?.();
    this.unlistenExternalLibrary?.();
    this.unlistenWindowResize?.();
    this.unlistenVsbProgress?.();
    this.unlistenVsbFinished?.();
    this.unlistenSetlistsChanged?.();
    this.unlistenServerSongs?.();
    this.unlistenRemoteProject?.();
    this.unlistenServerRoom?.();
    this.unlistenUpdateReady?.();
    document.removeEventListener("pointerdown", this.onDocumentPointerDown);
    void this.unlistenImport?.();
    void this.unlistenServerSync?.();
    this.songMedia?.cleanup();
  }

  firstUpdated() {
    this.focusActiveBrowseField();
    // ⋮ of the song toolbar: opening, closing, arrows, and counting uses.
    this.unbindSongBar = bindBarActions(this);
  }

  /** Clicking outside the setlist menu or the key list closes it. */
  private onDocumentPointerDown = (event: PointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (this.setlistMenuOpen && !target?.closest(".setlist-menu, .active-set-btn, [data-action='set'], [data-action='add-to-set']")) {
      this.setlistMenuOpen = false;
      this.pendingSetlistSong = null;
    }
    if (this.keyToken && !target?.closest(".search-wrap")) {
      this.keyToken = null;
    }
  };

  updated(changed: Map<string, unknown>) {
    // Another song, chords hidden or moved: the chord shown no longer fits.
    if (["currentFilename", "showChords", "viewTranspose", "editOpen"].some((name) => changed.has(name))) closeChordDock();
    if (changed.has("projection") || changed.has("projecting")) {
      if (this.isProjectionActive()) {
        requestAnimationFrame(() => this.scrollActiveStanzaIntoView());
      }
    }
    if (changed.has("currentSong") || changed.has("currentFilename") || changed.has("serverLibrary")) {
      // After this update, since it sets state of its own.
      queueMicrotask(() => void this.syncSongMedia());
    }
  }

  private scrollActiveStanzaIntoView(behavior: ScrollBehavior = "smooth") {
    const active = this.querySelector<HTMLElement>(".song-stanza.active");
    if (!active) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    active.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : behavior });
  }

  // ── Derived helpers ────────────────────────────────────────────────────

  private isProjectionActive(): boolean {
    return Boolean(
      this.projecting &&
        this.projection &&
        this.projection.slides.length > 0 &&
        !this.projection.blank,
    );
  }

  private onSplitterPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const splitter = event.currentTarget as HTMLElement;
    splitter.setPointerCapture(event.pointerId);
    this.splitterDragging = true;
    document.body.classList.add("workspace-resizing");
  };

  private onSplitterPointerMove = (event: PointerEvent) => {
    if (!this.splitterDragging) return;
    const workspace = this.querySelector<HTMLElement>(".workspace");
    if (!workspace) return;
    const rect = workspace.getBoundingClientRect();
    const padLeft = Number.parseFloat(getComputedStyle(workspace).paddingLeft) || 0;
    const width = Math.round(
      Math.min(
        BROWSE_PANE_MAX,
        Math.max(BROWSE_PANE_MIN, event.clientX - rect.left - padLeft),
      ),
    );
    this.browsePaneWidth = width;
  };

  private onSplitterPointerUp = (event: PointerEvent) => {
    if (!this.splitterDragging) return;
    this.splitterDragging = false;
    document.body.classList.remove("workspace-resizing");
    const splitter = event.currentTarget as HTMLElement;
    if (splitter.hasPointerCapture(event.pointerId)) {
      splitter.releasePointerCapture(event.pointerId);
    }
    localStorage.setItem(BROWSE_PANE_WIDTH_KEY, String(this.browsePaneWidth));
  };

  private setBrowsePaneWidth(width: number) {
    this.browsePaneWidth = Math.round(Math.min(BROWSE_PANE_MAX, Math.max(BROWSE_PANE_MIN, width)));
    localStorage.setItem(BROWSE_PANE_WIDTH_KEY, String(this.browsePaneWidth));
  }

  /** Keyboard alternative to dragging the splitter (WCAG 2.1.1). */
  private onSplitterKeydown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? BROWSE_PANE_STEP_LARGE : BROWSE_PANE_STEP;
    const width =
      event.key === "ArrowLeft"
        ? this.browsePaneWidth - step
        : event.key === "ArrowRight"
          ? this.browsePaneWidth + step
          : event.key === "Home"
            ? BROWSE_PANE_MIN
            : event.key === "End"
              ? BROWSE_PANE_MAX
              : null;
    if (width === null) return;
    event.preventDefault();
    event.stopPropagation();
    this.setBrowsePaneWidth(width);
  };

  /** Pointer alternative to dragging (WCAG 2.5.7): double-click toggles default and widest. */
  private onSplitterDblClick = () => {
    this.setBrowsePaneWidth(
      this.browsePaneWidth < (BROWSE_PANE_DEFAULT + BROWSE_PANE_MAX) / 2
        ? BROWSE_PANE_MAX
        : BROWSE_PANE_DEFAULT,
    );
  };

  private focusSearchField(selectAll = false) {
    const input = this.querySelector<HTMLInputElement>("#search-input");
    if (!input) return;
    input.focus({ preventScroll: true });
    if (selectAll) input.select();
  }

  private focusActiveBrowseField() {
    requestAnimationFrame(() => {
      if (this.browseMode === "search") this.focusSearchField();
    });
  }

  // ── Library / data ─────────────────────────────────────────────────────

  private async refreshLibraryStatus() {
    this.libraryStatus = await api.getLibraryStatus();
  }

  private async refreshSongs() {
    const generation = ++this.songsRefreshGeneration;
    try {
      let songs: SongRow[];
      if (this.browseMode === "favorites") {
        songs = await api.searchSongs("", true);
      } else if (this.browseMode === "history") {
        const history = await api.getHistory(50);
        // Numbers, keys and stars come from the index, as in the other lists.
        const library = new Map((await api.searchSongs("", false)).map((row) => [row.filename, row]));
        songs = history.map(
          ([filename, title], index) => library.get(filename) ?? syntheticRow(index, filename, title),
        );
      } else if (this.browseMode === "setlist") {
        songs = await this.setlistRows();
      } else {
        if (this.query.includes("#")) await this.loadKeyOptions();
        const { key, text } = parseSearch(this.query, this.keys);
        if (key) {
          const inKey = await api.listByKey(key);
          if (text) {
            const matching = new Set((await api.searchSongs(text, false)).map((row) => row.filename));
            songs = inKey.filter((row) => matching.has(row.filename));
          } else {
            songs = inKey;
          }
        } else {
          songs = await api.searchSongs(text, false);
        }
      }
      if (generation !== this.songsRefreshGeneration) return;
      this.songs = songs;
      if (this.browseMode === "search") void this.selectOnlyHit();
      this.updateOnlineSearch();
    } catch {
      // Library may not be open yet (no songs folder selected, or still loading).
      if (generation !== this.songsRefreshGeneration) return;
      this.songs = [];
      this.updateOnlineSearch();
    }
  }

  /** A search with exactly one hit selects and shows it; focus stays in the field. */
  private async selectOnlyHit() {
    if (!this.query.trim() || this.songs.length !== 1) return;
    const only = this.songs[0].filename;
    if (only === this.currentFilename) return;
    if (this.editOpen || hasPendingEdits(this.adhocPendingEdits)) return;
    await this.selectSong(only);
  }

  /** Items of the current setlist in service order, with titles from the index. */
  private async setlistRows(): Promise<SongRow[]> {
    const files = (this.currentSetlist?.items ?? [])
      .filter((item) => item.type === "song" && item.file)
      .map((item) => item.file!);
    if (!files.length) return [];
    const library = new Map((await api.searchSongs("", false)).map((row) => [row.filename, row]));
    return files.map(
      (file, index) =>
        library.get(file) ?? syntheticRow(index, file, file.replace(/\.(pro|cho)$/i, "")),
    );
  }

  /** Stop a running online search and drop its results. */
  private cancelWebSearch() {
    this.webSearchGeneration += 1;
    this.webResults = [];
    this.onlineSearch = NO_ONLINE_SEARCH;
    this.clearWebSelection();
  }

  private clearWebSelection() {
    if (this.currentFilename && isWebResultId(this.currentFilename)) {
      this.currentFilename = null;
      this.currentSong = null;
    }
  }

  /** The library search for the current query finished: offer, keep or drop the online search. */
  private updateOnlineSearch() {
    const { key, text } = parseSearch(this.query, this.keys);
    const eligible =
      this.webSearchEnabled &&
      this.browseMode === "search" &&
      !key &&
      text.length >= ONLINE_SEARCH_MIN_CHARS &&
      this.songs.length === 0;
    const next = onlineSearchAfter(this.onlineSearch, text, eligible);
    if (next === this.onlineSearch) return;
    // Another query, or none: results and a running search belong to the old one.
    this.webSearchGeneration += 1;
    this.webResults = [];
    this.clearWebSelection();
    this.onlineSearch = next;
  }

  /** Look online for the offered query; the operator asked for it. */
  private async searchOnline() {
    const current = this.onlineSearch;
    if (current.status === "none" || current.status === "searching") return;
    const query = current.query;
    const generation = ++this.webSearchGeneration;
    this.webResults = [];
    this.clearWebSelection();
    this.onlineSearch = { status: "searching", query };
    try {
      const results = await api.searchWebSongs(query);
      if (generation !== this.webSearchGeneration) return;
      this.webResults = results;
      this.onlineSearch = { status: "found", query };
      if (results.length > 0) await this.selectSong(webResultId(0));
    } catch (err) {
      if (generation !== this.webSearchGeneration) return;
      const message = err instanceof Error ? err.message : String(err);
      this.onlineSearch = { status: "failed", query, message: message || "The online search failed." };
    }
  }

  /** Cancel: back to the offer; a late answer is ignored. */
  private stopOnlineSearch() {
    if (this.onlineSearch.status !== "searching") return;
    this.webSearchGeneration += 1;
    this.onlineSearch = { status: "offer", query: this.onlineSearch.query };
  }

  private async saveWebResult() {
    if (!this.currentFilename || !isWebResultId(this.currentFilename)) return;
    const candidate = this.webResults[webResultIndex(this.currentFilename)];
    if (!candidate) return;
    // A server library saves to the song server, like edits do.
    if (!this.songEditsAllowed()) {
      this.showToast("Library is read-only", "error");
      return;
    }
    const where = this.serverLibrary ? "the church's song server" : "your songs folder";
    const ok = await confirm(`Save "${candidate.title}" to ${where}?`, {
      title: "Save song",
      kind: "info",
    });
    if (!ok) return;
    try {
      const saved = await api.saveWebSong(candidate.chordpro_content);
      await this.refreshLibraryStatus();
      await this.refreshSongs();
      this.currentSong = saved;
      this.currentFilename = saved.parsed.meta.filename as string;
      this.showToast(`Saved ${candidate.title}`, "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.showToast(message, "error");
    }
  }

  private async loadKeyOptions() {
    if (this.keysLoaded) return;
    try {
      this.keys = await api.listKeys();
      this.keysLoaded = true;
    } catch {
      // Library not open yet.
    }
  }

  private resetAdhocEdits() {
    this.adhocEditingBlockKey = null;
    this.adhocPendingEdits = new Map();
  }

  private canAdhocEdit(): boolean {
    if (!this.songEditsAllowed()) return false;
    if (!this.currentSong) return false;
    if (this.currentFilename && isWebResultId(this.currentFilename)) return false;
    return Boolean(this.currentSong.projection.filename);
  }

  /** Song edits save to the folder, or to the song server for a server library. */
  private songEditsAllowed(): boolean {
    return !this.readOnly || Boolean(this.serverLibrary);
  }

  private selectedSongIsActive(): boolean {
    return Boolean(this.currentFilename && this.currentFilename === this.activeSelectionId);
  }

  private async confirmDiscardPendingEdits(): Promise<boolean> {
    const fullEditChanged = this.editorChanged();
    if (!fullEditChanged && !hasPendingEdits(this.adhocPendingEdits)) return true;
    const save = await confirm(
      "This song has unsaved corrections. Save them before continuing?",
      {
        title: "Unsaved corrections",
        kind: "info",
        okLabel: "Save",
        cancelLabel: "More options",
      },
    );
    if (save) {
      const saved = fullEditChanged ? await this.saveSong() : await this.saveAdhocEdits();
      if (saved) this.editOpen = false;
      return saved;
    }
    const discard = await confirm("Discard the corrections?", {
      title: "Unsaved corrections",
      kind: "warning",
      okLabel: "Discard",
      cancelLabel: "Cancel",
    });
    if (discard) {
      this.editOpen = false;
      this.resetAdhocEdits();
    }
    return discard;
  }

  private async selectSong(file: string) {
    if (file === this.currentFilename) return;
    if (!(await this.confirmDiscardPendingEdits())) return;
    // Another song leaves the editor (asked above when it had changes).
    this.editOpen = false;
    const generation = ++this.selectionGeneration;
    this.resetAdhocEdits();
    this.currentFilename = file;
    this.viewTranspose = 0;
    if (isWebResultId(file)) {
      const candidate = this.webResults[webResultIndex(file)];
      if (!candidate) {
        this.currentSong = null;
        return;
      }
      const loaded = await api.previewWebSong(candidate.chordpro_content);
      if (generation !== this.selectionGeneration || this.currentFilename !== file) return;
      this.currentSong = loaded;
      return;
    }
    const loaded = await api.loadSong(file);
    if (generation !== this.selectionGeneration || this.currentFilename !== file) return;
    this.currentSong = loaded;
  }

  private async pickFolder() {
    try {
      if (!(await this.confirmDiscardPendingEdits())) return;
      if (this.projecting) {
        await api.closeProjectionWindows();
      }
      this.libraryStatus = await api.pickSongsFolder();
      this.applyConfig(await api.getConfig());
      await this.refreshSongs();
      if (this.libraryStatus?.songs_folder) {
        this.showToast("Songs folder updated");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.showToast(message, "error");
    }
  }

  private async rescan() {
    this.libraryStatus = await api.rescanSongs();
    await this.refreshSongs();
    this.showToast("Library rescanned");
  }

  // ── Projection ─────────────────────────────────────────────────────────

  private applyProjectionSnapshot(snapshot: ProjectionSnapshot) {
    if (!shouldAcceptProjectionSnapshot(this.projectionRevision, snapshot)) return;
    const structure = projectionStructureSignature(snapshot.projection.slides);
    const sessionChanged = snapshot.session_id !== this.projectionSessionId;
    if (shouldResetStanzaSequence(this.projectionSessionId, this.projectionStructure, snapshot)) {
      this.stanzaNumberInput.reset();
    }
    if (sessionChanged) {
      this.activeSelectionId = snapshot.session_id ? snapshot.projection.filename ?? null : null;
    }
    this.projectionRevision = snapshot.revision;
    this.projectionSessionId = snapshot.session_id;
    this.projectionStructure = structure;
    this.projection = snapshot.projection;
    this.activeProjectionTitle = snapshot.session_id
      ? snapshot.projection.title ?? "Untitled"
      : null;
  }

  private async projectLoadedSong() {
    this.stanzaNumberInput.reset();
    if (!this.currentFilename || !this.currentSong) return;

    const sourceId = this.currentFilename;
    const snapshot = isWebResultId(sourceId)
      ? await api.projectSong({ content: this.currentSong.parsed.raw })
      : await api.projectSong({ filename: sourceId });
    this.applyProjectionSnapshot(snapshot);
    this.activeSelectionId = sourceId;

    this.projecting = true;
    // Leave text fields so digits, arrows and B drive the projection at once
    // (Enter in the search field projects). Ctrl+F returns to searching.
    this.querySelector<HTMLElement>("psa150-song-list li:focus")?.blur();
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && isTextEntryTarget(focused) && this.contains(focused)) {
      focused.blur();
    }
    this.keyToken = null;
    await this.updateComplete;

    await api.openAudienceWindow();
    if (this.projectToStage) {
      await api.openStageWindow();
    }
    if (this.audienceMonitor !== SIMULATED_DISPLAY_ID) {
      await getCurrentWebviewWindow().setFocus();
    }
    await this.updateComplete;
    this.scrollActiveStanzaIntoView();
  }

  private async advanceSlide(direction: "next" | "prev") {
    if (!this.projecting || !this.projection?.slides.length) return;
    this.applyProjectionSnapshot(
      direction === "next" ? await api.nextSlide() : await api.previousSlide(),
    );
  }

  /** Up/Down: the next or previous stanza in the sung order. */
  private async advanceStanza(direction: "next" | "prev") {
    this.stanzaNumberInput.reset();
    if (!this.projecting || !this.projection?.slides.length) return;
    this.applyProjectionSnapshot(await api.stepStanza(direction === "next"));
  }

  private async showOrderPosition(position: number) {
    this.stanzaNumberInput.reset();
    if (!this.projecting || !this.projection?.slides.length) return;
    this.applyProjectionSnapshot(await api.showOrderPosition(position));
  }

  private async jumpToStanza(slideIndex: number) {
    this.stanzaNumberInput.reset();
    if (!this.projecting || !this.projection?.slides.length) return;
    this.applyProjectionSnapshot(await api.showSlide(slideIndex));
  }

  // ── Editing ────────────────────────────────────────────────────────────

  /**
   * The song editor, the same as the song server's web client: Visual,
   * Chords and ChordPro with its preview. Edits the selected song; a song
   * found online opens as a new song to check and save.
   */
  private openEdit() {
    if (!this.currentSong || !this.currentFilename) return;
    if (hasPendingEdits(this.adhocPendingEdits)) {
      this.showToast("Save or discard the inline corrections before opening the editor", "info");
      return;
    }
    if (isWebResultId(this.currentFilename)) {
      this.openWebDraft();
      return;
    }
    if (!this.songEditsAllowed()) {
      this.showToast("Library is read-only", "error");
      return;
    }
    this.openEditor("edit", this.currentSong.parsed.raw, null);
  }

  private openNewSong() {
    if (!this.songEditsAllowed() || !this.libraryStatus?.songs_folder) {
      this.showToast(this.libraryStatus?.songs_folder ? "Library is read-only" : "Choose a songs folder first", "error");
      return;
    }
    this.openEditor("new", NEW_SONG_TEMPLATE, null);
  }

  /** A song found online, in the editor to check before it is saved to the library. */
  private openWebDraft() {
    if (!this.currentFilename || !isWebResultId(this.currentFilename)) return;
    const candidate = this.webResults[webResultIndex(this.currentFilename)];
    if (!candidate) return;
    if (!this.songEditsAllowed()) {
      this.showToast("Library is read-only", "error");
      return;
    }
    this.openEditor("web", candidate.chordpro_content, html`Found on
      <a href=${candidate.source_url} target="_blank" rel="noopener noreferrer">${candidate.source_name}</a>.
      Check the words and chords, then save to add it to the library.`);
  }

  private openEditor(kind: EditorKind, source: string, note: TemplateResult | null) {
    this.editorKind = kind;
    this.editorSource = source;
    this.editorNote = note;
    this.editorError = "";
    this.editorBusy = false;
    this.editOpen = true;
  }

  /** The editor's text as it is now, or null while it is closed. */
  private editorText(): string | null {
    if (!this.editOpen) return null;
    return this.querySelector<Psa150SongEditor>("psa150-song-editor")?.currentSource() ?? this.editorSource;
  }

  private editorChanged(): boolean {
    return this.editOpen && Boolean(this.querySelector<Psa150SongEditor>("psa150-song-editor")?.changed());
  }

  /** Back in the editor: asks first when there are changes. */
  private async closeEditor() {
    if (this.editorChanged()) {
      const leave = await confirm("Leave the editor without saving your changes?", {
        title: "Unsaved changes",
        kind: "warning",
        okLabel: "Leave",
        cancelLabel: "Keep editing",
      });
      if (!leave) return;
    }
    this.editOpen = false;
  }

  private async saveSong(source = this.editorText()): Promise<boolean> {
    if (source === null) return false;
    if (this.editorKind !== "edit") return this.saveNewSong(source);
    if (!this.currentSong || !this.currentFilename || isWebResultId(this.currentFilename)) return false;
    this.editorBusy = true;
    this.editorError = "";
    try {
      this.currentSong = await api.saveSong(this.currentFilename, source, this.currentSong.content_hash);
      this.editOpen = false;
      this.showToast(this.serverLibrary ? "Song saved to the song server" : "Song saved", "success");
      await this.refreshSongs();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const saved = message.includes("FILE_SAVED_INDEX_FAILED");
      if (saved) {
        this.currentSong = await api.loadSong(this.currentFilename).catch(() => this.currentSong);
        this.editOpen = false;
        this.showToast(message, "error");
      } else {
        // The editor stays open with the text, so nothing typed is lost.
        this.editorError = message;
      }
      return saved;
    } finally {
      this.editorBusy = false;
    }
  }

  /** A new song, or one found online, from the editor: its text kept as written. */
  private async saveNewSong(source: string): Promise<boolean> {
    this.editorBusy = true;
    this.editorError = "";
    try {
      const saved = await api.createSong(source);
      this.editOpen = false;
      await this.refreshLibraryStatus();
      await this.refreshSongs();
      this.currentSong = saved;
      this.currentFilename = saved.parsed.meta.filename as string;
      this.showToast(this.serverLibrary ? "Song added to the song server" : "Song added", "success");
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("FILE_SAVED_INDEX_FAILED")) {
        this.editOpen = false;
        await this.refreshSongs();
        this.showToast(message, "error");
        return true;
      }
      this.editorError = message;
      return false;
    } finally {
      this.editorBusy = false;
    }
  }

  // ── Chords from the web ────────────────────────────────────────────────

  private chordsGeneration = 0;

  /** A library song with words and not one chord (only those get the offer). */
  private songLacksChords(): boolean {
    if (!this.canAdhocEdit() || !this.currentSong) return false;
    const lines = this.currentSong.parsed.sections.flatMap((section) => section.lines);
    return lines.some((line) => line.text.trim()) && lines.every((line) => !line.chords.length);
  }

  /** Opens the dialog and searches for the song's title at once. */
  private openChords() {
    if (!this.currentSong) return;
    this.chordsOpen = true;
    this.chordsQuery = (this.currentSong.parsed.meta.title as string) || "";
    this.chordsKeyChoice = "song";
    void this.searchChords();
  }

  private closeChords() {
    this.chordsGeneration += 1;
    this.chordsOpen = false;
    this.chordsSearching = false;
    this.chordsFound = null;
  }

  /** Looks online and lays each version over the song, best first. */
  private async searchChords() {
    const query = this.chordsQuery.trim();
    if (query.length < 3 || !this.currentSong) {
      this.showToast("Search for at least 3 characters", "info");
      return;
    }
    const generation = ++this.chordsGeneration;
    const raw = this.currentSong.parsed.raw;
    this.chordsSearching = true;
    this.chordsFound = null;
    try {
      const candidates = await api.searchWebSongs(query);
      if (generation !== this.chordsGeneration) return;
      this.chordsFound = candidates
        .map((candidate) => ({ candidate, match: matchChords(raw, candidate.chordpro_content) }))
        .sort((a, b) => b.match.matched - a.match.matched);
      this.chordsChosen = 0;
    } catch (err) {
      if (generation !== this.chordsGeneration) return;
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (generation === this.chordsGeneration) this.chordsSearching = false;
    }
  }

  /** The chosen version laid over the song, in the chosen key. */
  private chordsMatch(): ChordMatch | null {
    const found = this.chordsFound?.[this.chordsChosen];
    if (!found || !this.currentSong) return null;
    return matchChords(this.currentSong.parsed.raw, found.candidate.chordpro_content, this.chordsKeyChoice);
  }

  /** Saves the song with its new chords, like the editor's Save. */
  private async saveChords() {
    const match = this.chordsMatch();
    if (!match || !this.currentSong || !this.currentFilename || this.chordsSaving) return;
    this.chordsSaving = true;
    try {
      this.currentSong = await api.saveSong(this.currentFilename, match.chordpro, this.currentSong.content_hash);
      this.closeChords();
      this.showToast(this.serverLibrary ? "Chords saved to the song server" : "Chords saved", "success");
      await this.refreshSongs();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      this.chordsSaving = false;
    }
  }

  /** Leave the line being corrected; corrections stay until saved or discarded. */
  private exitAdhocEdit() {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches(".song-lyric-editable")) focused.blur();
    this.adhocEditingBlockKey = null;
  }

  private discardAdhocEdits() {
    this.exitAdhocEdit();
    this.resetAdhocEdits();
  }

  /**
   * Keys in a line being corrected stay there (no stanza or song navigation).
   * Enter saves, Esc leaves, Up/Down move to the line above or below.
   */
  private onAdhocLineKeydown = (event: KeyboardEvent) => {
    event.stopPropagation();
    const line = event.currentTarget as HTMLElement;
    if (event.key === "Escape") {
      event.preventDefault();
      this.exitAdhocEdit();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.exitAdhocEdit();
      if (hasPendingEdits(this.adhocPendingEdits)) void this.saveAdhocEdits();
    } else if (
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
    ) {
      const lines = [...this.querySelectorAll<HTMLElement>(".song-lyric-editable")];
      const next = lines[lines.indexOf(line) + (event.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      const offset = window.getSelection()?.focusOffset ?? 0;
      next.focus();
      const text = next.firstChild;
      const range = document.createRange();
      if (text) range.setStart(text, Math.min(offset, text.textContent?.length ?? 0));
      else range.setStart(next, 0);
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };

  private onAdhocLineInput(
    provenance: { sectionIndex: number; lineIndex: number },
    originalText: string,
    event: Event,
  ) {
    const text = (event.target as HTMLElement).textContent ?? "";
    const key = sourceLineKey(provenance.sectionIndex, provenance.lineIndex);
    const existing = this.adhocPendingEdits.get(key);
    const original = existing?.original ?? originalText;
    const next = new Map(this.adhocPendingEdits);
    if (text === original) {
      next.delete(key);
    } else {
      next.set(key, { original, text });
    }
    this.adhocPendingEdits = next;
  }

  private async saveAdhocEdits(): Promise<boolean> {
    if (!this.currentSong?.projection.filename || !hasPendingEdits(this.adhocPendingEdits)) {
      return false;
    }
    const filename = this.currentSong.projection.filename;
    try {
      this.currentSong = await api.saveSongLines(
        filename,
        this.currentSong.content_hash,
        collectLineEdits(this.adhocPendingEdits),
      );
      this.resetAdhocEdits();
      this.showToast(this.serverLibrary ? "Corrections saved to the song server" : "Corrections saved", "success");
      await this.refreshSongs();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("FILE_SAVED_INDEX_FAILED")) {
        this.currentSong = await api.loadSong(filename).catch(() => this.currentSong);
        this.resetAdhocEdits();
      }
      this.showToast(message, "error");
      return message.includes("FILE_SAVED_INDEX_FAILED");
    }
  }

  private displayLineText(
    provenance: { sectionIndex: number; lineIndex: number },
    originalText: string,
  ): string {
    return applyPendingEditsToLineText(
      provenance.sectionIndex,
      provenance.lineIndex,
      originalText,
      this.adhocPendingEdits,
    );
  }

  private async deleteSong() {
    if (!this.currentSong || !this.currentFilename || isWebResultId(this.currentFilename)) return;
    const filename = this.currentFilename;
    const title = (this.currentSong.parsed.meta.title as string) || "Untitled";
    const ok = await confirm(`Delete "${title}" (${filename})? A recovery copy will be kept.`, {
      title: "Delete song",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
    try {
      await api.deleteSong(filename);
      this.currentSong = null;
      this.currentFilename = null;
      this.editOpen = false;
      await this.refreshSongs();
      if (this.duplicatesOpen) await this.refreshDuplicates();
      this.showToast("Song deleted; recovery copy retained", "success");
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async transpose(delta: number) {
    this.applyProjectionSnapshot(
      await api.setTranspose((this.projection?.transpose_semitones ?? 0) + delta),
    );
  }

  // ── Import ─────────────────────────────────────────────────────────────

  private async ensureSongsFolder(): Promise<boolean> {
    if (this.libraryStatus?.songs_folder) return true;
    const proceed = await confirm(
      "Choose a folder where ChordPro (.pro) song files will be stored before importing.",
      {
        title: "Select songs folder",
        kind: "info",
        okLabel: "Choose folder",
        cancelLabel: "Cancel",
      },
    );
    if (!proceed) return false;
    this.libraryStatus = await api.pickSongsFolder();
    if (!this.libraryStatus?.songs_folder) {
      this.showToast("Import cancelled — no songs folder selected.", "error");
      return false;
    }
    await this.refreshSongs();
    return true;
  }

  private async runImportMdb() {
    if (this.importBusy) return;
    try {
      if (!(await this.ensureSongsFolder())) return;
      this.unlistenImport = await listen<ImportProgress>("import-progress", (event) => {
        this.updateImportProgress(event.payload);
      });
      this.importBusy = true;
      this.updateImportProgress({ current: 0, total: 0, song_title: "Preparing…" });
      this.importOpen = true;

      const report = await api.importMdb();
      await this.closeImport();
      this.importReport = report;
      this.importReportOpen = true;
      this.showToast(
        this.formatImportReport(report),
        report.failed > 0 ? "error" : report.cancelled || report.aborted_reason ? "info" : "success",
      );
      await this.refreshLibraryStatus();
      await this.refreshSongs();
    } catch (err) {
      await this.closeImport();
      const message = err instanceof Error ? err.message : String(err);
      if (message !== "Import cancelled") this.showToast(message, "error");
    }
  }

  private updateImportProgress(progress: ImportProgress) {
    this.importCurrent = progress.current;
    this.importTotal = progress.total;
    this.importSong = progress.song_title || "Preparing…";
  }

  private async closeImport() {
    this.importBusy = false;
    this.importOpen = false;
    if (this.unlistenImport) {
      await this.unlistenImport();
      this.unlistenImport = null;
    }
  }

  private formatImportReport(report: ImportReport): string {
    const warningNote = report.warnings.length > 0 ? ` (${report.warnings.length} warnings)` : "";
    const totals = `${report.written} imported, ${report.skipped} skipped, ${report.failed} failed`;
    if (report.aborted_reason) {
      return `Import stopped: ${report.aborted_reason}. ${totals}${warningNote}.`;
    }
    if (report.cancelled) {
      return `Import cancelled: ${totals}${warningNote}.`;
    }
    return `Import complete: ${totals}${warningNote}.`;
  }

  // ── Settings persistence ───────────────────────────────────────────────

  private async openSettings(section: SettingsSectionId = "library") {
    this.settingsQuery = "";
    this.activeSettingsSection = section;
    this.settingsOpen = true;
    void this.refreshServerRoom();
    void api.getTheme().then((theme) => { this.footerSize = theme.footer_size; }).catch(() => undefined);
    try {
      const [config, displays, remote] = await Promise.all([
        api.getConfig(),
        api.listDisplays(),
        api.getRemoteStatus().catch(() => null),
      ]);
      this.applyConfig(config);
      this.displays = displays;
      this.remoteStatus = remote;
    } catch {
      // Config not loaded yet.
    }
  }

  private applyConfig(config: AppConfig) {
    this.projectToStage = Boolean(config.project_to_stage);
    this.serverLibrary = config.server_library ?? null;
    this.lastLocalSongsFolder = config.last_local_songs_folder ?? null;
    this.serverUrl = this.serverLibrary?.url ?? "";
    this.readOnly = Boolean(config.read_only) || Boolean(this.serverLibrary);
    this.webSearchEnabled = config.web_search_enabled !== false;
    this.audienceMonitor = config.audience_monitor ?? "";
    this.autoSelectDisplay = config.auto_select_display !== false;
    this.stageMonitor = config.stage_monitor ?? "";
    this.showSongNumbers = config.show_song_numbers !== false;
    this.vsbSync = config.vsb_sync ?? null;
    this.serverRemoteEnabled = config.server_remote !== false;
    this.serverRoomSharing = config.server_room_sharing !== false;
    if (!this.webSearchEnabled) {
      this.cancelWebSearch();
    }
  }

  private async onAudienceMonitorChange(monitorId: string) {
    this.audienceMonitor = monitorId;
    await api.setAudienceMonitor(monitorId || null);
  }

  private async onAutoSelectDisplayChange(enabled: boolean) {
    this.autoSelectDisplay = enabled;
    await api.setAutoSelectDisplay(enabled);
  }

  private async onStageMonitorChange(monitorId: string) {
    this.stageMonitor = monitorId;
    await api.setStageMonitor(monitorId || null);
  }

  private async onProjectToStageChange(checked: boolean) {
    this.projectToStage = checked;
    await api.setProjectToStage(checked);
  }

  private async onFooterSizeChange(value: string) {
    const size = Number(value);
    if (!Number.isFinite(size)) return;
    this.footerSize = size;
    try {
      const theme = await api.getTheme();
      await api.saveTheme({ ...theme, footer_size: size });
    } catch (error) {
      this.showToast(String(error), "error");
    }
  }

  private async onReadOnlyChange(checked: boolean) {
    if (this.serverLibrary) return;
    this.readOnly = checked;
    await api.setReadOnly(checked);
    this.showToast(checked ? "Library is read-only" : "Edits enabled");
  }

  private async beginServerSyncProgress() {
    this.serverSyncing = true;
    this.serverSyncProgress = {
      phase: "preparing",
      label: "Preparing the connection",
      current: 0,
      total: null,
      unit: "steps",
    };
    try {
      await this.unlistenServerSync?.();
      this.unlistenServerSync = await listen<ServerSyncProgress>("server-sync-progress", (event) => {
        this.serverSignInWaiting = false;
        this.serverSyncProgress = event.payload;
      });
    } catch (error) {
      console.error("Could not subscribe to server synchronization progress", error);
      this.unlistenServerSync = null;
    }
  }

  private async endServerSyncProgress() {
    this.serverSyncing = false;
    this.serverSyncProgress = null;
    try {
      await this.unlistenServerSync?.();
    } catch (error) {
      console.error("Could not remove the server synchronization progress listener", error);
    } finally {
      this.unlistenServerSync = null;
    }
  }

  private async connectServerLibrary() {
    const url = this.serverUrl.trim();
    const token = this.serverToken.trim();
    if (!url || !token) {
      this.showToast("Enter the server URL and a desktop token", "error");
      return;
    }
    if (!(await this.confirmDiscardPendingEdits())) return;
    if (!(await this.confirmServerMerge())) return;
    await this.beginServerSyncProgress();
    try {
      this.libraryStatus = await api.connectServerLibrary(url, token);
      this.serverToken = "";
      this.applyConfig(await api.getConfig());
      await this.refreshSongs();
      this.showToast(`Library merged: ${this.libraryStatus.song_count} songs available offline`, "success");
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      await this.endServerSyncProgress();
    }
  }

  /** Connecting uploads local-only songs; ask first when there are any. */
  private async confirmServerMerge(): Promise<boolean> {
    if (this.serverLibrary || (this.libraryStatus?.song_count ?? 0) === 0) return true;
    return confirm(
      `Connecting will add any of these ${this.libraryStatus?.song_count} local songs that the server does not already have, then download the merged library. Exact matches are skipped; differing versions remain separate. Your original files stay unchanged. Continue?`,
      { title: "Merge with server library", kind: "warning" },
    );
  }

  /** Server URL field: check it is a song server shortly after typing stops. */
  private onServerUrlInput(value: string) {
    this.serverUrl = value;
    if (this.serverProbeTimer) clearTimeout(this.serverProbeTimer);
    const generation = ++this.serverProbeGeneration;
    if (!value.trim()) {
      this.serverProbe = { status: "idle" };
      return;
    }
    this.serverProbe = { status: "checking" };
    this.serverProbeTimer = setTimeout(async () => {
      this.serverProbeTimer = null;
      try {
        const probe = await api.probeSongServer(value);
        if (generation !== this.serverProbeGeneration) return;
        this.serverProbe = {
          status: "ok",
          desktopSignIn: probe.desktop_sign_in,
          initialized: probe.initialized,
        };
      } catch (error) {
        if (generation !== this.serverProbeGeneration) return;
        this.serverProbe = {
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }, SERVER_PROBE_DELAY_MS);
  }

  /** Sign in on the server in the browser; the desktop receives its token. */
  private async signInServerLibrary() {
    const url = this.serverUrl.trim();
    if (!url) return;
    if (!(await this.confirmDiscardPendingEdits())) return;
    if (!(await this.confirmServerMerge())) return;
    await this.beginServerSyncProgress();
    this.serverSignInWaiting = true;
    this.serverSyncProgress = {
      phase: "signing in",
      label: "Finish signing in in your browser",
      current: 0,
      total: null,
      unit: "steps",
    };
    try {
      this.libraryStatus = await api.signInServerLibrary(url);
      this.applyConfig(await api.getConfig());
      await this.refreshSongs();
      this.showToast(`Connected: ${this.libraryStatus.song_count} songs available offline`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith("SIGN_IN_CANCELLED")) {
        this.showToast("Sign-in cancelled");
      } else {
        this.showToast(message, "error");
      }
    } finally {
      this.serverSignInWaiting = false;
      await this.endServerSyncProgress();
    }
  }

  private async syncServerLibrary() {
    if (!(await this.confirmDiscardPendingEdits())) return;
    await this.beginServerSyncProgress();
    try {
      this.libraryStatus = await api.syncServerLibrary();
      this.applyConfig(await api.getConfig());
      await this.refreshSongs();
      this.showToast(`Library synchronized: ${this.libraryStatus.song_count} songs available offline`, "success");
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      await this.endServerSyncProgress();
    }
  }

  private async disconnectServerLibrary() {
    const returnsToLocal = Boolean(this.lastLocalSongsFolder);
    const accepted = await confirm(
      returnsToLocal
        ? "Return to your previous local ChordPro library? The server cache will remain on this computer, and the song server will stop listing this computer."
        : "Disconnect this server library? Its cached song files will remain on this computer, but the library will close and the song server will stop listing this computer.",
      { title: returnsToLocal ? "Return to local library" : "Disconnect song server", kind: "warning" },
    );
    if (!accepted) return;
    try {
      await api.disconnectServerLibrary();
      this.applyConfig(await api.getConfig());
      await this.refreshLibraryStatus();
      await this.refreshSongs();
      this.showToast(returnsToLocal ? "Returned to local song library" : "Song server disconnected");
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), "error");
    }
  }

  private formatServerSyncTime(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? value : date.toLocaleString();
  }

  /** Settings, Church server, not connected: URL check, browser sign-in, token fallback. */
  private renderServerConnect(): TemplateResult {
    const probe = this.serverProbe;
    const signInReady = probe.status === "ok" && probe.desktopSignIn && probe.initialized;
    const needsToken = probe.status === "ok" && !probe.desktopSignIn;
    let status: TemplateResult | typeof nothing = nothing;
    if (probe.status === "checking") {
      status = html`Checking the address…`;
    } else if (probe.status === "error") {
      status = html`${probe.message}`;
    } else if (probe.status === "ok" && !probe.initialized) {
      status = html`This song server has not been set up yet. Open it in a browser to create the church first.`;
    } else if (probe.status === "ok") {
      status = html`Psalm150 song server found${needsToken ? " · this server needs a desktop token" : ""}`;
    }
    const probeClass =
      probe.status === "error" || (probe.status === "ok" && !probe.initialized)
        ? "error"
        : probe.status === "ok"
          ? "ok"
          : "";
    return html`
      <p class="settings-hint">Connect to your church's Psalm150 song server. You sign in with your server username and password in the browser. Local-only songs are then added to the server and the merged library is downloaded for offline use; exact content matches are not duplicated.</p>
      <label class="settings-field server-url-field">
        <span>Server URL</span>
        <input
          type="url"
          inputmode="url"
          autocomplete="url"
          placeholder="https://songs.example.org"
          aria-describedby="server-probe"
          aria-invalid=${probe.status === "error" ? "true" : "false"}
          .value=${this.serverUrl}
          ?disabled=${this.serverSyncing}
          @input=${(event: Event) => this.onServerUrlInput((event.target as HTMLInputElement).value)}
        />
      </label>
      <p class="server-probe ${probeClass}" id="server-probe" role="status">${status}</p>
      <div class="settings-actions">
        ${this.serverSignInWaiting
          ? html`<button class="ghost" @click=${() => api.cancelServerSignIn()}>Cancel sign-in</button>`
          : html`<button class="primary" ?disabled=${!signInReady || this.serverSyncing} @click=${() => this.signInServerLibrary()}>${this.serverSyncing ? "Connecting…" : "Sign in with browser"}</button>`}
      </div>
      ${this.renderServerSyncProgress()}
      <details class="server-token-fallback" ?open=${needsToken}>
        <summary>Use a desktop token instead</summary>
        <p class="settings-hint">Paste a desktop token created under Connect desktop on the server.</p>
        <label class="settings-field"><span>Desktop token</span><input type="password" autocomplete="off" placeholder="psa_d_…" .value=${this.serverToken} @input=${(event: Event) => (this.serverToken = (event.target as HTMLInputElement).value)} /></label>
        <button class="secondary" ?disabled=${this.serverSyncing || !this.serverUrl.trim()} @click=${() => this.connectServerLibrary()}>Connect with token</button>
      </details>`;
  }

  private renderServerSyncProgress() {
    const live = html`<p class="visually-hidden" role="status">${this.serverSyncing
      ? `${this.serverSyncProgress?.label ?? "Preparing the connection"}`
      : ""}</p>`;
    return html`${live}${this.renderServerSyncCard()}`;
  }

  private renderServerSyncCard() {
    if (!this.serverSyncing) return nothing;
    const progress = this.serverSyncProgress;
    const total = progress?.total ?? 0;
    const determinate = total > 0;
    const percentage = determinate
      ? Math.min(100, Math.round(((progress?.current ?? 0) / total) * 100))
      : 0;
    const amount = !determinate
      ? "One moment…"
      : progress?.unit === "bytes"
        ? `${this.formatByteCount(progress.current)} / ${this.formatByteCount(total)}`
        : progress?.unit === "songs"
          ? `${progress.current.toLocaleString()} / ${total.toLocaleString()} songs`
          : `${percentage}%`;

    return html`
      <div class="server-sync-status">
        <div class="server-sync-heading">
          <span class="server-sync-kicker">${progress?.phase ?? "preparing"}</span>
          <strong>${progress?.label ?? "Preparing the connection"}</strong>
          <span class="server-sync-amount">${determinate ? `${amount} · ${percentage}%` : amount}</span>
        </div>
        ${determinate
          ? html`<div
              class="server-sync-track"
              role="progressbar"
              aria-label=${progress?.label ?? "Synchronizing library"}
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow=${String(percentage)}
            ><span class="server-sync-fill" style="width:${percentage}%"></span></div>`
          : html`<div class="server-sync-waiting"><span class="server-sync-loader" aria-hidden="true"></span><span>Establishing a secure library session</span></div>`}
      </div>`;
  }

  private formatByteCount(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  // ── Visual Song Book sync ──────────────────────────────────────────────

  private async linkVsbDatabase() {
    try {
      const linked = await api.chooseVsbDatabase();
      if (linked === undefined) return;
      this.vsbSync = linked;
      this.showToast("Visual Song Book linked; synchronizing…", "success");
      await this.syncVsbNow();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async unlinkVsbDatabase() {
    const ok = await confirm(
      "Stop synchronizing with this Visual Song Book database? Neither the database nor your songs are changed.",
      { title: "Unlink Visual Song Book", kind: "warning", okLabel: "Unlink", cancelLabel: "Cancel" },
    );
    if (!ok) return;
    this.vsbSync = await api.unlinkVsbDatabase();
    this.showToast("Visual Song Book unlinked");
  }

  /** On-demand run. The backend reports progress and the result as events. */
  private async syncVsbNow() {
    if (!this.vsbSync || this.vsbSyncing) return;
    this.vsbSyncing = true;
    this.vsbProgress = { label: "Synchronizing with Visual Song Book", current: 0, total: 0 };
    try {
      const report = await api.syncVsbDatabase(true);
      if (report === null) {
        this.vsbSyncing = false;
        this.vsbProgress = null;
      }
    } catch {
      // The finished event carries the error.
    }
  }

  private async onVsbSyncFinished(result: VsbSyncFinished) {
    this.vsbSyncing = false;
    this.vsbProgress = null;
    // Background runs retry every minute; the icon keeps showing a lasting error.
    const previousError = this.vsbSync?.last_error ?? null;
    this.applyConfig(await api.getConfig());
    if (result.error) {
      if (result.error !== previousError) this.showToast(`VSB sync: ${result.error}`, "error");
      return;
    }
    const report = result.report;
    if (!report) return;
    const moved =
      report.files_written + report.files_created + report.files_deleted +
      report.rows_written + report.rows_inserted + report.rows_deleted + report.sent_to_server;
    if (moved > 0 || report.errors.length > 0) {
      this.showToast(
        `VSB sync: ${this.vsbSync?.last_summary ?? "done"}`,
        report.errors.length ? "error" : "success",
      );
    }
  }

  private renderVsbProgress() {
    if (!this.vsbSyncing) return nothing;
    const progress = this.vsbProgress;
    const total = progress?.total ?? 0;
    const percentage = total > 0 ? Math.min(100, Math.round(((progress?.current ?? 0) / total) * 100)) : null;
    return html`<div
      class="vsb-progress ${percentage === null ? "indeterminate" : ""}"
      role="progressbar"
      aria-label=${progress?.label || "Synchronizing with Visual Song Book"}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow=${percentage ?? nothing}
    ><span style=${percentage === null ? "" : `width:${percentage}%`}></span></div>`;
  }

  private vsbStatusTitle(): string {
    if (this.vsbSyncing) {
      const p = this.vsbProgress;
      return p && p.total > 0
        ? `${p.label || "Synchronizing with Visual Song Book"} (${p.current} / ${p.total})`
        : "Synchronizing with Visual Song Book…";
    }
    if (this.vsbSync?.last_error) return `Visual Song Book: ${this.vsbSync.last_error}`;
    const when = this.vsbSync?.last_synced_at
      ? ` · ${this.formatServerSyncTime(this.vsbSync.last_synced_at)}`
      : "";
    return `Synchronize with Visual Song Book now${this.vsbSync?.last_summary ? `\nLast: ${this.vsbSync.last_summary}${when}` : ""}`;
  }

  private async onWebSearchEnabledChange(checked: boolean) {
    this.webSearchEnabled = checked;
    await api.setWebSearchEnabled(checked);
    if (!checked) {
      this.cancelWebSearch();
    } else {
      this.updateOnlineSearch();
    }
  }

  private onStanzaNumberKeysChange(checked: boolean) {
    this.stanzaNumberKeys = checked;
    writeLocal(STANZA_NUMBER_KEYS_KEY, checked ? null : "off");
  }

  private async onShowSongNumbersChange(checked: boolean) {
    this.showSongNumbers = checked;
    await api.setShowSongNumbers(checked);
  }

  // ── Song list ordering ─────────────────────────────────────────────────

  /** Only library views sort by column; History keeps recency and Setlist keeps service order. */
  private isSortableView(): boolean {
    return this.browseMode === "search" || this.browseMode === "favorites";
  }

  private setSongSort(column: SongSortColumn) {
    this.songSort = toggleSongSort(this.songSort, column);
    localStorage.setItem(SONG_SORT_KEY, JSON.stringify(this.songSort));
  }

  /** Rows in display order: what the list shows and what keyboard navigation walks. */
  private get visibleSongs(): SongRow[] {
    if (!this.isSortableView()) return this.songs;
    const cache = this.sortedSongsCache;
    if (cache && cache.songs === this.songs && cache.sort === this.songSort) {
      return cache.sorted;
    }
    const sorted = sortSongs(this.songs, this.songSort);
    this.sortedSongsCache = { songs: this.songs, sort: this.songSort, sorted };
    return sorted;
  }

  private async onRemoteEnabledChange(checked: boolean) {
    try {
      if (checked) {
        this.remoteStatus = await api.startRemote();
        this.showToast(`Phone remote listening on port ${this.remoteStatus.port}`, "success");
      } else {
        await api.stopRemote();
        this.remoteStatus = null;
        this.showToast("Phone remote stopped");
      }
    } catch (err) {
      this.remoteStatus = null;
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async printSongbook() {
    const htmlDoc = await api.printSongbookHtml("Songbook", true);
    const win = window.open("", "_blank");
    if (!win) return;
    // Cut the link back to the console (and its Tauri IPC) before writing.
    win.opener = null;
    win.document.write(htmlDoc);
    win.document.close();
  }

  private async exportCcli() {
    const csv = await api.exportCcliReport("2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z");
    this.showToast("CCLI report copied to console");
    console.log(csv);
  }

  // ── Setlists ──────────────────────────────────────────────────────────

  /**
   * Reload setlists and keep the active one (remembered per PC). There is no
   * automatic default: a setlist becomes active when it is picked in the
   * Setlist view, or when a song is added while none is active.
   */
  private async refreshSetlists() {
    try {
      this.setlists = await api.listSetlists();
    } catch {
      this.setlists = [];
      this.currentSetlist = null;
      return;
    }
    const wanted = this.currentSetlist?.id ?? readLocal(CURRENT_SETLIST_KEY);
    this.currentSetlist = this.setlists.find((setlist) => setlist.id === wanted) ?? null;
    void api.setActiveSetlist(this.currentSetlist?.id ?? null).catch(() => undefined);
  }

  /** Sets changed on the song server (or this PC's edits were uploaded). */
  private async onSetlistsChanged(report: SetSyncReport) {
    await this.refreshSetlists();
    if (this.browseMode === "setlist") await this.refreshSongs();
    for (const name of report.conflicts) {
      this.showToast(`“${name}” was changed elsewhere; your changes are kept as a copy`, "info");
    }
    if (report.skipped_items) {
      this.showToast(`${report.skipped_items} setlist song(s) are not on the song server and were removed from the set`, "info");
    }
  }

  /**
   * Songs changed on the song server arrived in the offline copy (the
   * projection of one is already rebuilt). The song shown here is read
   * again, unless it has corrections not saved yet: then it only says so.
   */
  private async onServerSongsChanged(change: ServerSongsChanged) {
    const file = this.currentFilename;
    const index = file ? change.filenames.indexOf(file) : -1;
    if (!file || index < 0) return;
    const title = change.titles[index] ?? file;
    if (this.editOpen || this.editorChanged() || hasPendingEdits(this.adhocPendingEdits)) {
      this.showToast(`“${title}” was changed on the song server`, "info");
      return;
    }
    const generation = this.selectionGeneration;
    try {
      const loaded = await api.loadSong(file);
      if (generation !== this.selectionGeneration || this.currentFilename !== file) return;
      this.currentSong = loaded;
      this.showToast(`“${title}” was updated from the song server`, "info");
    } catch (err) {
      console.error(err);
    }
  }

  /** A leader's phone asked to project a song or a set item. */
  private async onRemoteProject(request: RemoteProject) {
    try {
      if (request.set_id) {
        await this.refreshSetlists();
        const setlist = this.setlists.find((candidate) => candidate.id === request.set_id);
        if (setlist && this.currentSetlist?.id !== setlist.id) await this.chooseSetlist(setlist);
      }
      await this.selectSong(request.filename);
      if (this.currentFilename !== request.filename) return;
      await this.projectLoadedSong();
      if (request.transpose) this.applyProjectionSnapshot(await api.setTranspose(request.transpose));
      if (request.issued_by) this.showToast(`Projected from ${request.issued_by}'s phone`, "info");
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async onServerRemoteChange(enabled: boolean) {
    try {
      await api.setServerRemoteEnabled(enabled);
      this.serverRemoteEnabled = enabled;
      this.showToast(enabled ? "Leaders can now steer this PC from their phones" : "Remote control through the song server is off", enabled ? "success" : "info");
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private setServerRoom(room: ServerRoom | null) {
    // Keep what the operator is typing; follow a rename made elsewhere.
    if (!this.serverRoom || this.roomNameDraft === this.serverRoom.room_name || !room) {
      this.roomNameDraft = room?.room_name ?? "";
    }
    this.serverRoom = room;
  }

  /** Asks the song server for this PC's room; quiet when it cannot be reached. */
  private async refreshServerRoom() {
    try {
      this.setServerRoom(await api.getServerRoom());
    } catch {
      // Offline or an older server: the last known room stays.
    }
  }

  private async renameServerRoom(name: string | null) {
    if (name !== null && (!name.trim() || name.trim() === this.serverRoom?.room_name)) return;
    this.roomRenaming = true;
    try {
      const room = await api.renameServerRoom(name === null ? null : name.trim());
      this.roomNameDraft = room.room_name;
      this.serverRoom = room;
      this.showToast(`This PC's room is now called ${room.room_name}`, "success");
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      this.roomRenaming = false;
    }
  }

  private async onServerRoomSharingChange(enabled: boolean) {
    try {
      await api.setServerRoomSharing(enabled);
      this.serverRoomSharing = enabled;
      this.showToast(enabled ? "People can follow the words in this PC's room" : "The words are no longer shared in this PC's room", enabled ? "success" : "info");
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async copyRoomLink() {
    if (!this.serverRoom?.join_url) return;
    try {
      await navigator.clipboard.writeText(this.serverRoom.join_url);
      this.showToast("Room link copied", "success");
    } catch {
      this.showToast(this.serverRoom.join_url, "info");
    }
  }

  private setReadyUpdate(update: UpdateInfo) {
    const isNew = this.readyUpdate?.version !== update.version;
    this.readyUpdate = update;
    if (isNew) {
      this.announce(`Psalm150 ${update.version} is ready. It installs when you close Psalm150.`, false);
    }
  }

  /** Shown once a new version is downloaded; it installs on close or on restart. */
  private renderUpdateChip() {
    const update = this.readyUpdate;
    if (!update) return nothing;
    return html`<div class="toolbar-group" role="group" aria-label="Update">
      <button
        class="ghost compact toolbar-btn update-btn"
        type="button"
        title="Psalm150 ${update.version} is downloaded (you have ${update.current_version}). It installs when you close Psalm150. Click to restart and install it now."
        @click=${() => void this.restartToUpdate()}
      >${icon("install", 16)}<span>Update ready</span></button>
    </div>`;
  }

  private async restartToUpdate() {
    const update = this.readyUpdate;
    if (!update) return;
    const message = this.projecting
      ? `Restarting closes the projection for a moment. Install Psalm150 ${update.version} now?`
      : `Restart Psalm150 now to install ${update.version}? Otherwise it installs when you close Psalm150.`;
    const ok = await confirm(message, {
      title: "Update ready",
      kind: "info",
      okLabel: "Restart now",
      cancelLabel: "Later",
    });
    if (!ok) return;
    try {
      await api.restartToUpdate();
    } catch (err) {
      this.showToast(`Update failed: ${String(err)}`, "error");
    }
  }

  private renderRoomChip() {
    const room = this.serverRoom;
    if (!room || !this.serverLibrary) return nothing;
    const shared = room.public_rooms && this.serverRoomSharing;
    const title = shared
      ? `Room name. Leaders pick this PC by it, and anyone can follow the words at ${room.join_url}. Click to change.`
      : `Room name. Leaders pick this PC by it. The words are not shared in the room. Click to change.`;
    return html`<div class="toolbar-group" role="group" aria-label="Room">
      <button
        class="ghost compact toolbar-btn room-btn ${shared ? "" : "muted"}"
        type="button"
        title=${title}
        aria-label="Room ${room.room_name}${shared ? "" : ", words not shared"}"
        @click=${() => this.openSettings("server")}
      >${icon(shared ? "follow" : "remote", 16)}<span>${room.room_name}</span></button>
    </div>`;
  }

  private renderRoomSettings() {
    const room = this.serverRoom;
    if (!room) {
      return html`<p class="settings-hint">This PC's room name shows here once the song server answers.</p>`;
    }
    const busy = this.roomRenaming;
    return html`
      <h4 class="settings-subheading">Room</h4>
      <div class="settings-row room-rename">
        <label class="settings-row-label" for="room-name-input">Room name</label>
        <input
          id="room-name-input"
          type="text"
          maxlength="30"
          autocomplete="off"
          spellcheck="false"
          .value=${this.roomNameDraft}
          ?disabled=${busy}
          @input=${(event: Event) => (this.roomNameDraft = (event.target as HTMLInputElement).value)}
          @keydown=${(event: KeyboardEvent) => {
            event.stopPropagation();
            if (event.key === "Enter") void this.renameServerRoom(this.roomNameDraft);
          }}
        />
      </div>
      <div class="settings-actions">
        <button class="secondary" ?disabled=${busy || !this.roomNameDraft.trim() || this.roomNameDraft.trim() === room.room_name} @click=${() => this.renameServerRoom(this.roomNameDraft)}>Rename</button>
        <button class="ghost" ?disabled=${busy} @click=${() => this.renameServerRoom(null)}>Pick another flower</button>
      </div>
      <p class="settings-hint settings-note">Leaders pick this PC by its room name in the remote on their phones. It keeps the name until someone changes it, here or on the song server.</p>
      <label class="settings-check"><input type="checkbox" .checked=${this.serverRoomSharing} @change=${(e: Event) => this.onServerRoomSharingChange((e.target as HTMLInputElement).checked)} /><span>Let people follow the projected words in this room</span></label>
      ${room.public_rooms
        ? html`<p class="settings-hint">Anyone who opens <strong>${room.join_url.replace(/\/join\/[^/]*$/, "/join")}</strong> and types <strong>${room.room_name}</strong> sees the words on this screen on their own phone, as large as they need. Useful for people who cannot read the screen. Only the words are shared, while something is projected.</p>
            <div class="settings-actions"><button class="ghost" @click=${() => this.copyRoomLink()}>Copy the room link</button></div>`
        : html`<p class="settings-hint">The church's owner has turned rooms off on the song server, so no one can follow the words.</p>`}`;
  }

  private async chooseSetlist(setlist: Setlist | null) {
    this.currentSetlist = setlist;
    writeLocal(CURRENT_SETLIST_KEY, setlist?.id ?? null);
    void api.setActiveSetlist(setlist?.id ?? null).catch(() => undefined);
    if (this.browseMode === "setlist") await this.refreshSongs();
  }

  private setlistHasSong(setlist: Setlist | null, filename: string | null): boolean {
    if (!setlist || !filename) return false;
    return setlist.items.some((item) => item.file === filename);
  }

  /** Songs that can go in a setlist: library files, not web previews. */
  private setlistCandidate(): string | null {
    if (!this.currentSong || !this.currentFilename || isWebResultId(this.currentFilename)) return null;
    return this.currentFilename;
  }

  /** Close the set picker; `refocus` returns focus to its button. */
  private closeSetlistMenu(refocus: boolean) {
    if (!this.setlistMenuOpen) return;
    const hadFocus = this.querySelector(".setlist-menu")?.contains(document.activeElement) ?? false;
    this.setlistMenuOpen = false;
    this.pendingSetlistSong = null;
    if (refocus || hadFocus) {
      void this.updateComplete.then(() =>
        this.querySelector<HTMLElement>(".active-set-btn")?.focus({ preventScroll: true }),
      );
    }
  }

  /** A set picked in the title bar becomes active; a song waiting for one goes in. */
  private async pickActiveSet(setlist: Setlist | null) {
    const pending = this.pendingSetlistSong;
    this.closeSetlistMenu(true);
    await this.chooseSetlist(setlist);
    if (!setlist) {
      this.showToast("No active set");
      return;
    }
    if (pending && pending === this.setlistCandidate() && !this.setlistHasSong(setlist, pending)) {
      await this.toggleSongInSetlist(setlist);
    } else {
      this.showToast(`${setlist.name} is the active set`);
    }
  }

  /** A new set from the picker: it becomes active, with the waiting song in it. */
  private async createActiveSet() {
    const pending = this.pendingSetlistSong;
    const name = this.newSetlistName.trim() || (await defaultSetlistName());
    try {
      let created = await api.createSetlist(name, localIsoDate(new Date()));
      if (pending && pending === this.setlistCandidate()) created = await api.addToSetlist(created.id, pending);
      this.setlists = [created, ...this.setlists];
      this.closeSetlistMenu(true);
      await this.chooseSetlist(created);
      this.showToast(pending ? `Added to ${name}, now the active set` : `${name} is the active set`, "success");
      if (this.browseMode === "setlist") await this.refreshSongs();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  /** Tabbing out of the popup closes it. */
  private onSetlistMenuFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (!next) return;
    if (this.querySelector(".setlist-anchor")?.contains(next)) return;
    this.setlistMenuOpen = false;
    this.pendingSetlistSong = null;
  };

  private async toggleSetlistMenu() {
    if (this.setlistMenuOpen) {
      this.closeSetlistMenu(true);
      return;
    }
    this.newSetlistName = await defaultSetlistName();
    await this.refreshSetlists();
    this.setlistMenuOpen = true;
    await this.updateComplete;
    this.querySelector<HTMLElement>(".setlist-menu-item, .setlist-menu input")?.focus();
  }

  private replaceSetlist(updated: Setlist) {
    this.setlists = this.setlists.map((setlist) => (setlist.id === updated.id ? updated : setlist));
    if (this.currentSetlist?.id === updated.id) this.currentSetlist = updated;
  }

  private async toggleSongInSetlist(setlist: Setlist) {
    const filename = this.setlistCandidate();
    if (!filename) return;
    try {
      if (this.setlistHasSong(setlist, filename)) {
        this.replaceSetlist(await api.removeFromSetlist(setlist.id, filename));
        this.showToast(`Removed from ${setlist.name}`);
      } else {
        const updated = await api.addToSetlist(setlist.id, filename);
        this.replaceSetlist(updated);
        if (!this.currentSetlist) await this.chooseSetlist(updated);
        this.showToast(`Added to ${setlist.name}`, "success");
      }
      if (this.browseMode === "setlist") await this.refreshSongs();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  /**
   * + on a song, or Alt+S: into the active set (the button also takes it out
   * again). With none active, the title bar's set picker opens, and the song
   * goes in the set chosen there.
   */
  private async addSelectedToSetlist(toggle = false) {
    const filename = this.setlistCandidate();
    if (!filename) {
      this.showToast("Select a song from the library first");
      return;
    }
    const active = this.currentSetlist;
    if (!active) {
      if (!this.setlistMenuOpen) await this.toggleSetlistMenu();
      this.pendingSetlistSong = filename;
      return;
    }
    if (this.setlistHasSong(active, filename) && !toggle) {
      this.showToast(`Already in ${active.name}`);
      return;
    }
    await this.toggleSongInSetlist(active);
  }

  /** Project the setlist song after the one on screen (or the first). */
  private async projectNextInSetlist() {
    const songs = (this.currentSetlist?.items ?? []).filter((item) => item.type === "song" && item.file);
    const index = songs.findIndex((item) => item.file === this.activeSelectionId);
    const next = songs[index + 1];
    if (!next) {
      this.showToast(songs.length ? "End of the setlist" : "The setlist is empty");
      return;
    }
    await this.selectSong(next.file!);
    if (this.currentFilename !== next.file) return;
    await this.projectLoadedSong();
    // The set's key for this song (a leader may have transposed it).
    if (next.transpose) this.applyProjectionSnapshot(await api.setTranspose(next.transpose));
  }

  // ── Favourites ─────────────────────────────────────────────────────────

  /**
   * A server library takes its favourites from the song server (the same
   * star as the web client's); a folder library keeps its own.
   */
  private async refreshFavorites() {
    try {
      this.favoriteFiles = new Set(await api.listFavorites());
    } catch {
      this.favoriteFiles = new Set();
    }
    if (!this.serverLibrary) return;
    try {
      const pulled = await api.pullServerFavorites();
      if (pulled) {
        this.favoriteFiles = new Set(pulled);
        if (this.browseMode === "favorites") await this.refreshSongs();
      }
    } catch {
      // Offline: the favourites from last time stay.
    }
  }

  private async toggleFavorite(filename: string) {
    try {
      const favorite = await api.toggleFavorite(filename);
      const next = new Set(this.favoriteFiles);
      if (favorite) next.add(filename);
      else next.delete(filename);
      this.favoriteFiles = next;
      this.showToast(favorite ? "Added to favourites" : "Removed from favourites", favorite ? "success" : "info");
      if (this.serverLibrary) {
        void api.pushServerFavorite(filename, favorite).catch((err) =>
          this.showToast(`The favourite is kept on this PC only: ${err instanceof Error ? err.message : String(err)}`, "error"));
      }
      await this.refreshSongs();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  // ── Browse views ───────────────────────────────────────────────────────

  /** Search button: back to the search view with the field focused. */
  private async showSearch() {
    if (this.browseMode !== "search") await this.setBrowseMode("search");
    requestAnimationFrame(() => this.focusSearchField(true));
  }

  /** Ctrl+E and Ctrl+1–4: open a view (never toggles back to Search). */
  private async showBrowseMode(mode: BrowseMode) {
    if (mode === "search") {
      await this.showSearch();
    } else if (this.browseMode !== mode) {
      await this.setBrowseMode(mode);
    }
  }

  /** Toolbar views toggle: pressing the active one returns to search. */
  private async setBrowseMode(mode: BrowseMode) {
    this.browseMode = this.browseMode === mode ? "search" : mode;
    this.keyToken = null;
    if (this.browseMode === "setlist") await this.refreshSetlists();
    await this.refreshSongs();
    await this.updateComplete;
    this.focusActiveBrowseField();
  }

  /** The search field selects its text whenever it gains focus, so typing replaces it. */
  private onSearchFocus(event: FocusEvent) {
    (event.target as HTMLInputElement).select();
  }

  /** A click that focuses the field would collapse the selection on mouseup; keep it. */
  private onSearchMouseDown(event: MouseEvent) {
    this.searchClickFocuses = document.activeElement !== event.target;
  }

  private onSearchMouseUp(event: MouseEvent) {
    if (!this.searchClickFocuses) return;
    this.searchClickFocuses = false;
    const input = event.target as HTMLInputElement;
    if (input.selectionStart === input.selectionEnd) {
      event.preventDefault();
      input.select();
    }
  }

  private async onSearchInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.query = input.value;
    void this.refreshSongs();
    await this.updateKeyToken(input);
  }

  /** The × in the search field: empties it, shows every song, keeps the focus there. */
  private clearSearch() {
    const input = this.querySelector<HTMLInputElement>("#search-input");
    this.query = "";
    this.keyToken = null;
    if (input) {
      input.value = "";
      input.focus();
    }
    void this.refreshSongs();
  }

  private async updateKeyToken(input: HTMLInputElement) {
    const token = keyTokenAt(input.value, input.selectionStart ?? input.value.length);
    if (token) await this.loadKeyOptions();
    this.keyToken = token && matchingKeys(this.keys, token.partial).length > 0 ? token : null;
    this.keyMenuIndex = 0;
  }

  private chooseKey(key: string) {
    if (!this.keyToken) return;
    const next = applyKey(this.query, this.keyToken, key);
    this.query = next.query;
    this.keyToken = null;
    void this.refreshSongs();
    requestAnimationFrame(() => {
      const input = this.querySelector<HTMLInputElement>("#search-input");
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(next.caret, next.caret);
    });
  }

  // ── Toast ──────────────────────────────────────────────────────────────

  private anyModalOpen(): boolean {
    // The song editor is not one: it sits in the song pane, beside the list.
    return this.settingsOpen || this.importOpen ||
      this.importReportOpen || this.duplicatesOpen || this.chordsOpen;
  }

  /**
   * Show a message in the title bar and announce it to screen readers through
   * the live regions (WCAG 4.1.3). Errors stay until dismissed or replaced;
   * other messages stay long enough to read (longer for long text) and never
   * vanish while the pointer or focus is on them (WCAG 2.2.1).
   */
  private showToast(msg: string, tone: ToastTone = "info", action: { label: string; run: () => void } | null = null) {
    this.toastMsg = msg;
    this.toastTone = tone;
    this.toastAction = action;
    this.toastVisible = true;
    this.announce(msg, tone === "error");
    this.scheduleToastHide();
  }

  private scheduleToastHide() {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = null;
    if (this.toastHeld || this.toastTone === "error") return;
    // Long enough to reach a button such as Undo.
    const duration = Math.max(this.toastAction ? 10_000 : 5000, 2000 + this.toastMsg.length * 60);
    this.toastTimer = setTimeout(() => (this.toastVisible = false), duration);
  }

  private holdToast(held: boolean) {
    this.toastHeld = held;
    this.scheduleToastHide();
  }

  /** A toast from the song modules shared with the song server (shared/songs/). */
  private showSongToast(message: string, options: ToastOptions) {
    this.showToast(message, options.error ? "error" : "info", options.action ?? null);
  }

  private dismissToast() {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = null;
    this.toastHeld = false;
    this.toastVisible = false;
  }

  /** Clear first, so the same message twice is announced twice. */
  private announce(msg: string, assertive: boolean) {
    if (assertive) this.liveAlert = "";
    else this.liveStatus = "";
    void this.updateComplete.then(() => {
      if (assertive) this.liveAlert = msg;
      else this.liveStatus = msg;
    });
  }

  // ── Bootstrap ──────────────────────────────────────────────────────────

  private async bootstrapLibrary() {
    const config = await api.getConfig();
    this.applyConfig(config);
    const configuredFolder =
      typeof config.last_songs_folder === "string" ? config.last_songs_folder : null;

    await this.refreshLibraryStatus();
    await this.refreshSetlists();
    await this.refreshFavorites();
    await this.refreshSongs();

    // The backend attaches the remembered folder immediately, then rescans on a
    // background thread (large libraries can take 15s+). Poll until the folder or
    // song index is ready, and keep listening for library-changed in init().
    if (configuredFolder && !this.libraryStatus?.songs_folder) {
      for (let attempt = 0; attempt < 120; attempt++) {
        await delay(250);
        await this.refreshLibraryStatus();
        if (this.libraryStatus?.songs_folder) {
          await this.refreshSongs();
          break;
        }
      }
    }

    if (this.libraryStatus?.songs_folder && this.libraryStatus.song_count === 0) {
      for (let attempt = 0; attempt < 120; attempt++) {
        await delay(250);
        await this.refreshLibraryStatus();
        if ((this.libraryStatus?.song_count ?? 0) > 0) {
          await this.refreshSongs();
          break;
        }
      }
    } else if (this.libraryStatus?.songs_folder) {
      await this.refreshSongs();
    }

    if (!this.libraryStatus?.songs_folder) {
      this.showToast(
        configuredFolder
          ? "Could not reopen your songs folder — choose it again in Settings"
          : config.first_run_complete
            ? "Open Settings to select your songs folder"
            : "Welcome! Open Settings to select your songs folder",
        configuredFolder ? "error" : config.first_run_complete ? "info" : "success",
      );
    }
  }

  // ── Keyboard ───────────────────────────────────────────────────────────

  private allSelectableFiles(): string[] {
    return [
      ...this.visibleSongs.map((song) => song.filename),
      ...this.webResults.map((_, index) => webResultId(index)),
    ];
  }

  private async focusSongListRow(file: string) {
    await this.updateComplete;
    const row = this.querySelector<HTMLElement>(
      `psa150-song-list li[data-file="${CSS.escape(file)}"]`,
    );
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }

  private async navigateFilteredSongs(direction: "next" | "prev") {
    const files = this.allSelectableFiles();
    if (files.length === 0) return;

    const index = this.currentFilename ? files.indexOf(this.currentFilename) : -1;

    if (direction === "next") {
      const next = index < 0 ? files[0] : files[index + 1];
      if (!next) return;
      await this.selectSong(next);
      await this.focusSongListRow(next);
      return;
    }

    if (index <= 0) {
      if (index === 0) {
        this.focusActiveBrowseField();
        return;
      }
      const last = files[files.length - 1];
      await this.selectSong(last);
      await this.focusSongListRow(last);
      return;
    }

    const prev = files[index - 1];
    await this.selectSong(prev);
    await this.focusSongListRow(prev);
  }

  private async stopProjection() {
    if (!this.projecting) return;
    await api.closeProjectionWindows();
    this.projecting = false;
    await this.startFreshSearch();
  }

  /** After Esc ends a projection: empty search field, focused, ready for the next song. */
  private async startFreshSearch() {
    this.keyToken = null;
    const changed = this.query !== "" || this.browseMode !== "search";
    this.query = "";
    this.browseMode = "search";
    if (changed) await this.refreshSongs();
    await this.updateComplete;
    requestAnimationFrame(() => this.focusSearchField());
  }

  private onGlobalKeydown = async (event: KeyboardEvent) => {
    const target = event.target;
    // A sheet of the shared song modules (how to play a chord, the recorder)
    // takes the keys while it is open; Escape closes it, not the projection.
    if (document.querySelector("dialog.sheet[open]")) return;
    const macFullscreen = event.ctrlKey && event.metaKey && !event.altKey && event.code === "KeyF";
    if ((event.key === "F11" || macFullscreen) && !event.repeat) {
      event.preventDefault();
      void this.toggleFullscreen().catch((err) => console.error(err));
      return;
    }
    const digit = /^[0-9]$/.test(event.key);
    const numberShortcut = digit && this.stanzaNumberKeys &&
      !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.shiftKey && !event.isComposing && !event.defaultPrevented &&
      !isTextEntryTarget(target) && !isContentEditableTarget(target) &&
      !this.editOpen && !this.settingsOpen && !this.importOpen &&
      !this.importReportOpen && !this.duplicatesOpen && !this.chordsOpen &&
      this.projecting && this.projection?.slides.length;
    if (numberShortcut) {
      event.preventDefault();
      if (!event.repeat) {
        this.stanzaNumberInput.push(event.key, this.projection!.slides, (slideIndex) => {
          void this.jumpToStanza(slideIndex).catch((err) => this.showToast(String(err), "error"));
        });
      }
      return;
    }
    this.stanzaNumberInput.reset();

    if (event.key === "Escape") {
      // Taken already: ⋮ closed its menu, or the chord panel closed.
      if (event.defaultPrevented) return;
      if (this.setlistMenuOpen) {
        this.closeSetlistMenu(true);
        return;
      }
      if (this.adhocEditingBlockKey) {
        this.exitAdhocEdit();
        return;
      }
      // The editor uses Escape itself (to close its chord bubble); Back leaves it.
      if (this.editOpen) return;
      if (this.chordsOpen) {
        this.closeChords();
        return;
      }
      if (this.settingsOpen) {
        this.settingsOpen = false;
        return;
      }
      if (this.duplicatesOpen) {
        this.duplicatesOpen = false;
        return;
      }
      if (this.importReportOpen) {
        this.importReportOpen = false;
        return;
      }
      // The import dialog closes through its Cancel button only.
      if (this.importOpen) return;
      await this.stopProjection();
      return;
    }

    // Configurable shortcuts. Combos with Ctrl, Alt or Meta also work while
    // typing; plain keys (B, arrows) only outside text fields.
    const combo = comboFromEvent(event);
    const action = combo ? actionForCombo(this.shortcuts, combo) : null;
    const modalOpen = this.editOpen || this.settingsOpen || this.importOpen ||
      this.importReportOpen || this.duplicatesOpen || this.chordsOpen;
    const view = combo ? VIEW_SHORTCUTS[combo] : undefined;
    if (view && !modalOpen) {
      event.preventDefault();
      await this.showBrowseMode(view);
      return;
    }
    const typing = isTextEntryTarget(target) || isContentEditableTarget(target);
    if (action && combo && !modalOpen && (hasCommandModifier(combo) || !typing)) {
      if (await this.runShortcut(action)) {
        event.preventDefault();
        return;
      }
    }

    // Enter projects, except on a control that Enter activates itself (a
    // button, a checkbox, a link) and inside dialogs and the setlist popup.
    if (modalOpen || this.setlistMenuOpen) return;

    if (event.key === "Enter" && this.currentSong) {
      if (isTextEntryTarget(target) && !(target as HTMLElement).matches("#search-input")) {
        return;
      }
      if (isActivatableTarget(target)) return;
      event.preventDefault();
      await this.projectLoadedSong();
      return;
    }

    if (isTextEntryTarget(target) || isContentEditableTarget(target)) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (this.projecting && this.projection?.slides.length) {
        await this.advanceStanza("next");
      } else if (!this.projecting) {
        await this.navigateFilteredSongs("next");
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (this.projecting && this.projection?.slides.length) {
        await this.advanceStanza("prev");
      } else if (!this.projecting) {
        await this.navigateFilteredSongs("prev");
      }
    }
  };

  /** Run a configurable shortcut; false when it does not apply right now. */
  private async runShortcut(action: ShortcutAction): Promise<boolean> {
    const projectingSlides = Boolean(this.projecting && this.projection?.slides.length);
    switch (action) {
      case "add_to_setlist":
        await this.addSelectedToSetlist();
        return true;
      case "toggle_favorite": {
        const filename = this.setlistCandidate();
        if (!filename) {
          this.showToast("Select a song from the library first");
          return true;
        }
        await this.toggleFavorite(filename);
        return true;
      }
      case "focus_search":
        await this.showSearch();
        return true;
      case "blank":
        if (!this.projecting) return false;
        this.applyProjectionSnapshot(await api.blankScreen());
        return true;
      case "next_slide":
        if (!projectingSlides) return false;
        await this.advanceSlide("next");
        return true;
      case "previous_slide":
        if (!projectingSlides) return false;
        await this.advanceSlide("prev");
        return true;
    }
  }

  /** Settings: the next key combination becomes the recorded action's shortcut. */
  private onRecordShortcutKeydown = (event: KeyboardEvent) => {
    const action = this.recordingShortcut;
    if (!action) return;
    // Tab still moves focus (no keyboard trap) and ends recording.
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      this.recordingShortcut = null;
      this.shortcutError = null;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      this.recordingShortcut = null;
      this.shortcutError = null;
      return;
    }
    const noModifiers = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    if (noModifiers && (event.key === "Backspace" || event.key === "Delete")) {
      void this.setShortcut(action, "");
      return;
    }
    const combo = comboFromEvent(event);
    if (!combo) return;
    const problem = shortcutProblem(this.shortcuts, action, combo);
    if (problem) {
      this.shortcutError = problem;
      return;
    }
    void this.setShortcut(action, combo);
  };

  private async setShortcut(action: ShortcutAction, combo: string) {
    this.shortcuts = { ...this.shortcuts, [action]: combo };
    this.recordingShortcut = null;
    this.shortcutError = null;
    try {
      await api.saveShortcuts(this.shortcuts);
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async resetShortcuts() {
    this.shortcuts = { ...DEFAULT_SHORTCUTS };
    this.recordingShortcut = null;
    this.shortcutError = null;
    await api.saveShortcuts(this.shortcuts);
    this.showToast("Keyboard shortcuts reset");
  }

  private async onSearchKeydown(event: KeyboardEvent) {
    const keyOptions = this.keyToken ? matchingKeys(this.keys, this.keyToken.partial) : [];
    if (keyOptions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        this.keyMenuIndex = (this.keyMenuIndex + step + keyOptions.length) % keyOptions.length;
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        this.chooseKey(keyOptions[this.keyMenuIndex] ?? keyOptions[0]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.keyToken = null;
        return;
      }
    }
    if (event.key === "ArrowDown") {
      const first = this.visibleSongs[0];
      if (!first) return;
      event.preventDefault();
      await this.selectSong(first.filename);
      await this.updateComplete;
      const row = this.querySelector<HTMLElement>("psa150-song-list li[data-file]");
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "ArrowUp") {
      const last = this.visibleSongs[this.visibleSongs.length - 1];
      if (!last) return;
      event.preventDefault();
      await this.selectSong(last.filename);
      await this.updateComplete;
      const rows = this.querySelectorAll<HTMLElement>("psa150-song-list li[data-file]");
      rows[rows.length - 1]?.focus({ preventScroll: true });
      rows[rows.length - 1]?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "Enter") {
      const first = this.visibleSongs[0];
      if (!first) {
        // Nothing in the library: Enter asks online, as the list offers.
        const status = this.onlineSearch.status;
        if (status === "offer" || status === "failed") {
          event.preventDefault();
          event.stopPropagation();
          void this.searchOnline();
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (this.currentFilename !== first.filename) {
        await this.selectSong(first.filename);
      }
      await this.projectLoadedSong();
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────

  render() {
    // While a dialog is open everything behind it is inert (no focus, no clicks).
    const modalOpen = this.anyModalOpen();
    return html`
      ${this.renderHeader()}
      <div class="app-body" ?inert=${modalOpen}>
      ${this.renderActivityBar()}
      <main class="workspace" style="--browse-pane-width: ${this.browsePaneWidth}px">
        ${this.renderBrowsePane()}
        <div
          class="workspace-splitter"
          role="separator"
          tabindex="0"
          aria-orientation="vertical"
          aria-label="Resize song list"
          aria-controls="browse-pane"
          aria-valuemin=${BROWSE_PANE_MIN}
          aria-valuemax=${BROWSE_PANE_MAX}
          aria-valuenow=${this.browsePaneWidth}
          title="Drag, double-click, or use the arrow keys to resize the song list"
          @pointerdown=${this.onSplitterPointerDown}
          @pointermove=${this.onSplitterPointerMove}
          @pointerup=${this.onSplitterPointerUp}
          @pointercancel=${this.onSplitterPointerUp}
          @dblclick=${this.onSplitterDblClick}
          @keydown=${this.onSplitterKeydown}
        ></div>
        ${this.renderSongPane()}
      </main>
      </div>
      <psa150-modal
        class="settings-modal"
        heading="Settings"
        .subheading=${this.appVersion}
        variant="wide"
        ?open=${this.settingsOpen}
        .content=${this.renderSettingsContent()}
        @psa150-close=${() => {
          this.settingsOpen = false;
          this.recordingShortcut = null;
        }}
      ></psa150-modal>
      <psa150-modal
        class="duplicate-modal"
        heading="Possible duplicates"
        variant="wide"
        ?open=${this.duplicatesOpen}
        .content=${this.renderDuplicateReviewContent()}
        @psa150-close=${() => (this.duplicatesOpen = false)}
      ></psa150-modal>
      <psa150-modal
        heading="Chords from the web"
        variant="tall"
        ?open=${this.chordsOpen}
        .content=${this.renderChordsContent()}
        @psa150-close=${() => this.closeChords()}
      ></psa150-modal>
      <psa150-modal
        heading="Importing songbook"
        .dismissible=${false}
        ?open=${this.importOpen}
        .content=${this.renderImportContent()}
      ></psa150-modal>
      <psa150-modal
        heading="Import report"
        variant="tall"
        ?open=${this.importReportOpen}
        .content=${this.renderImportReportContent()}
        @psa150-close=${() => (this.importReportOpen = false)}
      ></psa150-modal>
      ${this.renderToast()}
      <div class="visually-hidden" role="status">${this.liveStatus}</div>
      <div class="visually-hidden" role="alert">${this.liveAlert}</div>
    `;
  }

  /**
   * The toast floats at the bottom of the window, above dialogs too, so the
   * title bar keeps only its button groups.
   */
  private renderToast() {
    // Screen readers get the message from the live regions in render().
    return html`<div
      class="toast ${this.toastTone} ${this.toastVisible ? "" : "hidden"}"
      @mouseenter=${() => this.holdToast(true)}
      @mouseleave=${() => this.holdToast(false)}
      @focusin=${() => this.holdToast(true)}
      @focusout=${() => this.holdToast(false)}
    ><span>${this.toastMsg}</span>${this.toastAction
      ? html`<button class="toast-action" type="button" @click=${() => {
          const action = this.toastAction;
          this.dismissToast();
          action?.run();
        }}>${this.toastAction.label}</button>`
      : nothing}${this.toastTone === "error"
      ? html`<button class="toast-dismiss" type="button" aria-label="Dismiss message" @click=${() => this.dismissToast()}>×</button>`
      : nothing}</div>`;
  }

  private renderHeader() {
    const song = this.currentSong;
    return html`
      <header
        class="app-header"
        data-tauri-drag-region
        ?inert=${this.anyModalOpen()}
        @dblclick=${this.onTitlebarDblClick}
      >
        ${this.renderVsbProgress()}
        <div class="brand" title=${this.appVersion ? `Psalm150 ${this.appVersion}` : "Psalm150"}>
          <div class="brand-mark">${unsafeHTML(BRAND_MARK)}</div>
          <strong class="brand-name">Psalm150</strong>
        </div>
        <div class="header-end app-no-drag">
          ${this.renderUpdateChip()}
          ${this.libraryStatus?.library_dirty
            ? html`<div class="toolbar-group" role="group" aria-label="Library">
                <button
                  type="button"
                  class="ghost compact toolbar-btn attention"
                  title="The songs folder has changed since it was last read. Click to read it again."
                  @click=${() => void this.rescan()}
                >${icon("sync", 16)}<span>Changed</span></button>
              </div>`
            : nothing}
          ${this.renderActiveSetPicker()}
          ${this.renderRoomChip()}
          <div class="toolbar-group projection-toolbar" role="group" aria-label="Projection and settings">
            <button
              class="ghost compact toolbar-btn ${this.projecting ? "pressed" : ""}"
              title="Project the selected song (Enter)"
              aria-keyshortcuts="Enter"
              ?disabled=${!song}
              @click=${() => this.projectLoadedSong()}
            >${icon("project", 16)}<span>Project</span></button>
            ${this.projecting
              ? html`
                  <button
                    class="ghost compact toolbar-btn icon-only"
                    title="Previous slide (←)"
                    aria-label="Previous slide"
                    @click=${() => this.advanceSlide("prev")}
                  >${icon("prev", 16)}</button>
                  <button
                    class="ghost compact toolbar-btn icon-only"
                    title="Next slide (→)"
                    aria-label="Next slide"
                    @click=${() => this.advanceSlide("next")}
                  >${icon("next", 16)}</button>
                  <button
                    class="ghost compact toolbar-btn ${this.projection?.blank ? "pressed" : ""}"
                    title="Blank the screen (${formatCombo(this.shortcuts.blank)})"
                    aria-pressed=${this.projection?.blank ? "true" : "false"}
                    @click=${async () => this.applyProjectionSnapshot(await api.blankScreen())}
                  >${icon("blank", 16)}<span>Blank</span></button>
                `
              : nothing}
            <button
              class="icon-btn toolbar-icon"
              type="button"
              title="Settings"
              aria-label="Settings"
              @click=${() => this.openSettings()}
            >${icon("settings", 16)}</button>
          </div>
        </div>
        <div class="window-controls app-no-drag">
          <button
            class="window-control"
            type="button"
            title="Minimize"
            aria-label="Minimize"
            @click=${() => void this.minimizeWindow()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 5h10" stroke="currentColor" stroke-width="1" />
            </svg>
          </button>
          <button
            class="window-control"
            type="button"
            title=${this.windowFullscreen ? "Exit full screen (F11)" : this.windowMaximized ? "Restore" : "Maximize"}
            aria-label=${this.windowFullscreen ? "Exit full screen" : this.windowMaximized ? "Restore" : "Maximize"}
            @click=${() => void this.toggleWindowMaximize()}
          >
            ${this.windowMaximized || this.windowFullscreen
              ? html`
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                    <path
                      d="M2.5 2.5V0.5h7v7h-2"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1"
                    />
                    <rect
                      x="0.5"
                      y="2.5"
                      width="7"
                      height="7"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1"
                    />
                  </svg>
                `
              : html`
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                    <rect
                      x="0.5"
                      y="0.5"
                      width="9"
                      height="9"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1"
                    />
                  </svg>
                `}
          </button>
          <button
            class="window-control close"
            type="button"
            title="Close"
            aria-label="Close"
            @click=${() => void this.closeWindow()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" stroke-width="1.2" />
            </svg>
          </button>
        </div>
      </header>
    `;
  }

  /**
   * Activity bar (as in VS Code): what the song list shows. The VSB sync
   * status sits at the bottom, like VS Code's account and manage icons.
   */
  private renderActivityBar() {
    const mode = (
      name: BrowseMode,
      label: string,
      keys: string,
      iconName: "search" | "setlist" | "history" | "favorites",
      onClick: () => unknown,
    ) => html`
      <button
        class="activity-btn ${this.browseMode === name ? "active" : ""}"
        type="button"
        title="${label} (${keys.replace(/Control/g, "Ctrl").split(" ").join(" or ")})"
        aria-label=${label}
        aria-keyshortcuts=${keys}
        aria-pressed=${this.browseMode === name ? "true" : "false"}
        @click=${onClick}
      >${icon(iconName, 22)}</button>
    `;
    return html`
      <nav class="activity-bar" aria-label="Song list views">
        ${mode("search", "Search", "Control+E Control+1", "search", () => this.showSearch())}
        ${mode("setlist", "Setlist", "Control+2", "setlist", () => this.setBrowseMode("setlist"))}
        ${mode("history", "History", "Control+3", "history", () => this.setBrowseMode("history"))}
        ${mode("favorites", "Favourites", "Control+4", "favorites", () => this.setBrowseMode("favorites"))}
        <span class="activity-spacer"></span>
        ${this.vsbSync
          ? html`<button
              class="activity-btn ${this.vsbSyncing ? "spinning" : ""} ${this.vsbSync.last_error ? "attention" : ""}"
              type="button"
              title=${this.vsbStatusTitle()}
              aria-label=${this.vsbSync.last_error
                ? "Synchronize with Visual Song Book (the last synchronization failed)"
                : "Synchronize with Visual Song Book"}
              ?disabled=${this.vsbSyncing}
              @click=${() => this.syncVsbNow()}
            >${icon("sync", 20)}</button>`
          : nothing}
      </nav>
    `;
  }

  private renderBrowsePane() {
    return html`
      <aside class="browse-pane" id="browse-pane" aria-label="Song list" style="width: ${this.browsePaneWidth}px">
        ${this.browseMode === "search" ? this.renderSearchToolbar() : this.renderViewToolbar()}
        <psa150-song-list
          class="song-list-host"
          label=${this.browseMode === "search"
            ? "Songs"
            : this.browseMode === "setlist"
              ? `Setlist${this.currentSetlist ? ` ${this.currentSetlist.name}` : ""}`
              : BROWSE_TITLES[this.browseMode]}
          .songs=${this.visibleSongs}
          .showNumbers=${this.showSongNumbers}
          .sort=${this.isSortableView() ? this.songSort : null}
          @psa150-sort=${(e: CustomEvent<SongSortColumn>) => this.setSongSort(e.detail)}
          .webResults=${this.webResults}
          .onlineSearch=${this.onlineSearch}
          @psa150-search-online=${() => this.searchOnline()}
          @psa150-stop-online=${() => this.stopOnlineSearch()}
          .currentFile=${this.currentFilename}
          .projecting=${this.projecting}
          @psa150-select=${(e: CustomEvent<string>) => this.selectSong(e.detail)}
          @psa150-focus-search=${() => this.focusActiveBrowseField()}
          @psa150-project=${async (e: CustomEvent<string>) => {
            if (this.currentFilename !== e.detail) await this.selectSong(e.detail);
            await this.projectLoadedSong();
          }}
        ></psa150-song-list>
      </aside>
    `;
  }

  private renderSearchToolbar() {
    const keyOptions = this.keyToken ? matchingKeys(this.keys, this.keyToken.partial) : [];
    const { key } = parseSearch(this.query, this.keys);
    return html`
      <div class="browse-toolbar">
        <form class="search-wrap" autocomplete="off" @submit=${(e: Event) => e.preventDefault()}>
          <span class="search-icon">${icon("search")}</span>
          <input
            id="search-input"
            type="text"
            name="psa150-library-query"
            aria-label="Search songs"
            placeholder="Search songs, numbers, or # for key…"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            role="combobox"
            aria-expanded=${keyOptions.length > 0 ? "true" : "false"}
            aria-controls="key-menu"
            aria-autocomplete="list"
            aria-activedescendant=${keyOptions.length > 0 ? `key-option-${this.keyMenuIndex}` : nothing}
            .value=${this.query}
            @focus=${(e: FocusEvent) => this.onSearchFocus(e)}
            @mousedown=${(e: MouseEvent) => this.onSearchMouseDown(e)}
            @mouseup=${(e: MouseEvent) => this.onSearchMouseUp(e)}
            @input=${(e: Event) => this.onSearchInput(e)}
            @click=${(e: Event) => this.updateKeyToken(e.target as HTMLInputElement)}
            @keydown=${(e: KeyboardEvent) => this.onSearchKeydown(e)}
          />
          ${key ? html`<span class="search-key-chip" title="Showing songs in ${key}"><span class="visually-hidden">Key filter:</span>${icon("key", 13)}${key}</span>` : nothing}
          ${this.query
            ? html`<button type="button" class="search-clear" aria-label="Clear search" title="Clear search" @click=${() => this.clearSearch()}>${icon("close", 14)}</button>`
            : nothing}
          ${keyOptions.length > 0
            ? html`
                <div class="combobox-list key-menu">
                  <div class="key-menu-heading" id="key-menu-heading">Songs in key</div>
                  <ul id="key-menu" class="dropdown-scroll" role="listbox" aria-labelledby="key-menu-heading">
                    ${keyOptions.map(
                      (option, index) => html`
                        <li
                          id="key-option-${index}"
                          role="option"
                          aria-selected=${index === this.keyMenuIndex ? "true" : "false"}
                          class=${index === this.keyMenuIndex ? "highlighted" : ""}
                          @mousedown=${(event: MouseEvent) => event.preventDefault()}
                          @click=${() => this.chooseKey(option)}
                        >${option}</li>
                      `,
                    )}
                  </ul>
                </div>
              `
            : nothing}
        </form>
        ${this.songEditsAllowed()
          ? html`<button
              type="button"
              class="song-action-btn new-song-btn"
              title="New song"
              aria-label="New song"
              @click=${() => this.openNewSong()}
            >${icon("plus")}</button>`
          : nothing}
      </div>
    `;
  }

  /** History, Favourites and Setlist: a title bar that closes back to search. */
  /**
   * History, Favourites and Setlist: one row as tall as the search heading.
   * The Setlist view puts its picker and Next song in that row.
   */
  private renderViewToolbar() {
    const mode = this.browseMode as Exclude<BrowseMode, "search">;
    const iconName = mode === "favorites" ? "favorites" : mode;
    return html`
      <div class="browse-toolbar view-toolbar">
        <span class="view-title-icon" aria-hidden="true">${icon(iconName, 16)}</span>
        ${mode === "setlist" ? this.renderSetlistPicker() : html`<h2 class="view-title">${BROWSE_TITLES[mode]}</h2>`}
        <button
          class="icon-btn view-close"
          type="button"
          title="Back to search (Ctrl+F)"
          aria-label="Back to search"
          @click=${() => this.setBrowseMode("search")}
        >${icon("close", 16)}</button>
      </div>
    `;
  }

  private renderSetlistPicker() {
    if (!this.setlists.length) {
      return html`<p class="setlist-empty">No setlists yet. Use the add-to-setlist button on a song to start one.</p>`;
    }
    return html`
      <psa150-select
        class="setlist-picker"
        label="Setlist"
        .options=${[
          ...(this.currentSetlist ? [] : [{ value: "", label: "Choose a setlist…" }]),
          ...this.setlists.map((setlist) => ({
            value: setlist.id,
            label: `${setlist.name} · ${setlist.items.length} ${setlist.items.length === 1 ? "song" : "songs"}`,
          })),
        ]}
        .value=${this.currentSetlist?.id ?? ""}
        @psa150-change=${(e: CustomEvent<string>) =>
          this.chooseSetlist(this.setlists.find((setlist) => setlist.id === e.detail) ?? null)}
      ></psa150-select>
      <button
        class="icon-btn view-close"
        type="button"
        title="Project the next song in the setlist"
        aria-label="Project the next song in the setlist"
        ?disabled=${!this.currentSetlist?.items.length}
        @click=${() => this.projectNextInSetlist()}
      >${icon("skipForward", 16)}</button>
    `;
  }

  private renderSongPane() {
    if (this.editOpen) {
      return html`
        <section class="song-pane editing" aria-labelledby="song-title">
          <psa150-song-editor
            .heading=${this.editorHeading()}
            .source=${this.editorSource}
            .note=${this.editorNote}
            .busy=${this.editorBusy}
            .error=${this.editorError}
            @psa150-save=${(event: CustomEvent<{ source: string }>) => void this.saveSong(event.detail.source)}
            @psa150-close=${() => void this.closeEditor()}
          ></psa150-song-editor>
        </section>
      `;
    }
    return html`
      <section class="song-pane ${this.projecting ? "projecting" : ""}" aria-labelledby="song-title">
        <header class="song-pane-header">
          <div class="song-pane-header-row">
            <h1 class="song-title" id="song-title">
              ${this.currentSong
                ? (this.currentSong.parsed.meta.title as string) || "Untitled"
                : "Select a song"}
            </h1>
            ${this.renderAdhocEditBar()}
            ${this.renderSongPaneSaveButton()}
            ${this.renderSongActions()}
          </div>
        </header>
        <div class="song-main">
          <div class="song-body scroll-region">
            ${this.renderSongNotices()}
            <div class="song-columns">
              <div class="song-content ${this.isProjectionActive() ? "projecting" : ""}">
                ${this.currentSong
                  ? html`<div class="song-title-meta">
                      <div class="song-title-meta-line">${this.renderSongTitleMeta()}</div>
                      ${this.renderSongSecondaryMeta()}
                    </div>`
                  : nothing}
                ${this.mediaHolder}
                ${this.renderSongContent()}
              </div>
              ${this.renderStanzaOrder()}
            </div>
          </div>
          ${this.chordDock}
        </div>

      </section>
    `;
  }

  /** The "On screen" line, pinned at the top of the song body. */
  private renderSongNotices() {
    const onScreen = this.renderStanzaNavigation();
    if (onScreen === nothing) return nothing;
    return html`<div class="song-notices">${onScreen}</div>`;
  }

  /**
   * Stanzas are switched with the number keys (and by clicking a stanza), so
   * there are no stanza buttons. While another song is previewed, say which
   * song the number keys still control.
   */
  private renderStanzaNavigation() {
    if (!this.projecting || !this.projection?.slides.length || this.selectedSongIsActive()) {
      return nothing;
    }
    return html`<div class="stanza-navigation">
      <span class="stanza-navigation-title">On screen: ${this.activeProjectionTitle ?? "—"}</span>
    </div>`;
  }

  private async openDuplicateReview() {
    this.settingsOpen = false;
    this.duplicatesOpen = true;
    await this.refreshDuplicates();
  }

  private async refreshDuplicates() {
    try {
      const [groups, recoveryItems] = await Promise.all([
        api.listDuplicateGroups(this.includeReviewedDuplicates),
        api.listRecoveryItems(),
      ]);
      this.duplicateGroups = groups;
      this.recoveryItems = recoveryItems;
      this.duplicatesStale = false;
      const selected = groups.find((group) => group.id === this.duplicateGroupId) ?? groups[0];
      if (selected) {
        this.selectDuplicateGroup(selected.id);
      } else {
        this.duplicateGroupId = null;
        this.duplicateLeft = null;
        this.duplicateRight = null;
      }
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private selectDuplicateGroup(groupId: string) {
    const group = this.duplicateGroups.find((candidate) => candidate.id === groupId);
    if (!group) return;
    this.duplicateGroupId = groupId;
    const filenames = group.candidates.map((candidate) => candidate.filename);
    if (!this.duplicateLeft || !filenames.includes(this.duplicateLeft)) {
      this.duplicateLeft = filenames[0] ?? null;
    }
    if (
      !this.duplicateRight ||
      !filenames.includes(this.duplicateRight) ||
      this.duplicateRight === this.duplicateLeft
    ) {
      this.duplicateRight = filenames.find((filename) => filename !== this.duplicateLeft) ?? null;
    }
  }

  private selectedDuplicateCandidate(filename: string | null): DuplicateCandidate | null {
    const group = this.duplicateGroups.find((candidate) => candidate.id === this.duplicateGroupId);
    return group?.candidates.find((candidate) => candidate.filename === filename) ?? null;
  }

  private async keepDuplicatePair() {
    const left = this.selectedDuplicateCandidate(this.duplicateLeft);
    const right = this.selectedDuplicateCandidate(this.duplicateRight);
    if (!left || !right || left.filename === right.filename) return;
    await api.markDuplicateKeepBoth(left.contentHash, right.contentHash);
    this.showToast("File pair marked as reviewed; both are kept", "success");
    await this.refreshDuplicates();
  }

  private async deleteDuplicateCandidate(candidate: DuplicateCandidate) {
    const ok = await confirm(
      `Delete "${candidate.title}" (${candidate.filename})? A verified recovery copy will be kept.`,
      {
        title: "Delete possible duplicate",
        kind: "warning",
        okLabel: "Delete file",
        cancelLabel: "Cancel",
      },
    );
    if (!ok) return;
    try {
      await api.deleteSong(candidate.filename);
      this.showToast("File deleted; recovery copy retained", "success");
      await this.refreshDuplicates();
      await this.refreshSongs();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private async restoreRecovery(item: RecoveryItem) {
    try {
      const filename = await api.restoreRecoveryItem(item.id);
      this.showToast(`Restored as ${filename}`, "success");
      await this.refreshDuplicates();
      await this.refreshSongs();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  private duplicateCandidateOptions(group: DuplicateGroup | undefined) {
    return (group?.candidates ?? []).map(
      (candidate) => html`<option value=${candidate.filename}>${candidate.filename}</option>`,
    );
  }

  private renderDuplicateCandidate(candidate: DuplicateCandidate | null) {
    if (!candidate) return html`<p class="empty-copy">Select a file to compare.</p>`;
    const lyrics = candidate.raw
      .split(/\r?\n/)
      .filter((line) => {
        const value = line.trim();
        return value !== "" && !value.startsWith("{") && !value.startsWith("#");
      })
      .map((line) => line.replace(/\[[^\]]+\]/g, ""))
      .join("\n");
    const chords = candidate.raw.match(/\[[^\]]+\]/g)?.join("  ") ?? "No chords";
    return html`
      <div class="duplicate-meta">
        <strong>${candidate.title || "Untitled"}</strong>
        <span>#${candidate.songNum ?? "—"}</span>
        <span>Key ${candidate.key ?? "—"}</span>
        <span>${candidate.modifiedAt ? new Date(candidate.modifiedAt).toLocaleString() : "Unknown date"}</span>
      </div>
      <h3>Lyrics</h3>
      <pre class="duplicate-text">${lyrics}</pre>
      <h3>Chords</h3>
      <pre class="duplicate-chords">${chords}</pre>
      <h3>Raw ChordPro</h3>
      <pre class="duplicate-raw">${candidate.raw}</pre>
      <button
        class="secondary compact"
        ?disabled=${this.readOnly}
        @click=${() => this.deleteDuplicateCandidate(candidate)}
      >Delete ${candidate.filename}</button>
    `;
  }

  private renderDuplicateReviewContent(): TemplateResult {
    const group = this.duplicateGroups.find((candidate) => candidate.id === this.duplicateGroupId);
    const left = this.selectedDuplicateCandidate(this.duplicateLeft);
    const right = this.selectedDuplicateCandidate(this.duplicateRight);
    return html`
      <div class="duplicate-toolbar">
        <label class="settings-check">
          <input
            type="checkbox"
            .checked=${this.includeReviewedDuplicates}
            @change=${(event: Event) => {
              this.includeReviewedDuplicates = (event.target as HTMLInputElement).checked;
              void this.refreshDuplicates();
            }}
          />
          <span>Show reviewed matches</span>
        </label>
        <div class="duplicate-refresh">
          <span role="status">${this.duplicatesStale ? html`<span class="badge">Files changed — refresh needed</span>` : nothing}</span>
          <button class="ghost compact" @click=${() => this.refreshDuplicates()}>Refresh</button>
        </div>
      </div>
      <div class="duplicate-layout">
        <aside class="duplicate-groups" aria-label="Groups of possible duplicates">
          ${this.duplicateGroups.length === 0
            ? html`<p class="empty-copy">No possible duplicates found.</p>`
            : this.duplicateGroups.map(
                (candidate) => html`
                  <button
                    class=${candidate.id === this.duplicateGroupId ? "active" : ""}
                    aria-pressed=${candidate.id === this.duplicateGroupId ? "true" : "false"}
                    @click=${() => this.selectDuplicateGroup(candidate.id)}
                  >
                    <strong>${candidate.candidates.map((item) => item.title || item.filename).join(" / ")}</strong>
                    <span>${candidate.reasons.join(" · ")}</span>
                    ${candidate.reviewed ? html`<em>Reviewed</em>` : nothing}
                  </button>
                `,
              )}
        </aside>
        <section class="duplicate-review">
          ${group
            ? html`
                <div class="duplicate-reasons">Why flagged: ${group.reasons.join(" · ")}</div>
                <div class="duplicate-selectors">
                  <select
                    aria-label="First file to compare"
                    .value=${this.duplicateLeft ?? ""}
                    @change=${(event: Event) =>
                      (this.duplicateLeft = (event.target as HTMLSelectElement).value)}
                  >${this.duplicateCandidateOptions(group)}</select>
                  <select
                    aria-label="Second file to compare"
                    .value=${this.duplicateRight ?? ""}
                    @change=${(event: Event) =>
                      (this.duplicateRight = (event.target as HTMLSelectElement).value)}
                  >${this.duplicateCandidateOptions(group)}</select>
                </div>
                <div class="duplicate-columns">
                  <article>${this.renderDuplicateCandidate(left)}</article>
                  <article>${this.renderDuplicateCandidate(right)}</article>
                </div>
                <div class="duplicate-actions">
                  <button class="primary" @click=${() => this.keepDuplicatePair()}>
                    Keep both and mark this pair reviewed
                  </button>
                </div>
              `
            : nothing}
        </section>
      </div>
      <section class="recovery-list">
        <h3>Recovery copies</h3>
        ${this.recoveryItems.length === 0
          ? html`<p class="empty-copy">No recovery copies yet.</p>`
          : this.recoveryItems.map(
              (item) => html`
                <div>
                  <span>${item.original_filename} · ${new Date(item.created_at).toLocaleString()}</span>
                  <button
                    class="secondary compact"
                    ?disabled=${this.readOnly}
                    @click=${() => this.restoreRecovery(item)}
                  >Restore</button>
                </div>
              `,
            )}
      </section>
    `;
  }

  private renderSongTitleMeta() {
    if (!this.currentSong) return nothing;
    const meta = this.currentSong.parsed.meta;
    const hasNum = meta.song_num != null && meta.song_num !== "";
    const hasKey = Boolean(meta.key);
    if (!hasNum && !hasKey) return nothing;
    return html`
      ${hasNum ? html`<span class="song-title-meta-num">#${meta.song_num}</span>` : nothing}
      ${hasKey ? html`<span class="song-title-meta-key">${transposeChord(String(meta.key), this.displayTranspose())}</span>` : nothing}
    `;
  }

  /**
   * The song's toolbar, the same as the song server's web client
   * (shared/songs/song-actions.ts): chords, the active set's + / ✓ (else
   * the favourite star) and edit in the bar; every action, with its name,
   * in ⋮, from where the ones used often come into the bar too.
   */
  private renderSongActions() {
    if (!this.currentSong) return nothing;
    const filename = this.setlistCandidate();
    const webResult = Boolean(this.currentFilename && isWebResultId(this.currentFilename));
    const chords = this.songHasChords();
    const steps = this.displayTranspose();
    const key = this.currentSong.parsed.meta.key as string | undefined;
    const value = key ? transposeChord(key, steps) : steps ? `${steps > 0 ? "+" : ""}${steps}` : "±0";
    const set = filename ? this.currentSetlist : null;
    const state: SongActionState = {
      chords: chords ? { shown: this.showChords } : undefined,
      transpose: chords ? { value, spoken: key ? `key ${value}` : steps ? `transposed ${value}` : "not transposed" } : undefined,
      set: set ? { name: set.name, inSet: this.setlistHasSong(set, filename!) } : undefined,
      addToSet: filename ? true : undefined,
      favorite: filename ? { on: this.favoriteFiles.has(filename) } : undefined,
      record: (this.serverSong && canRecord() && this.canAdhocEdit() && !this.hasRecordings) || undefined,
      findChords: this.songLacksChords() ? {} : undefined,
      copy: true,
      history: this.serverSong ? true : undefined,
      edit: this.songEditsAllowed() ? { label: webResult ? "Check and add to the library" : "Edit song" } : undefined,
      delete: this.canAdhocEdit() || undefined,
    };
    // Drawn again only when something in it changed, so an open ⋮ stays
    // open while the rest of the app redraws.
    const stateKey = JSON.stringify(state);
    if (stateKey !== this.songBar.key) this.songBar = { key: stateKey, html: barActions("song", songBarActions(state), 2) };
    return html`<div class="song-actions" @click=${(event: Event) => void this.onSongAction(event)}>${unsafeHTML(this.songBar.html)}</div>`;
  }

  /** A click in the song toolbar or its ⋮ menu (`data-action`, as in the web client). */
  private async onSongAction(event: Event) {
    const target = event.target as HTMLElement;
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (!action) return;
    const filename = this.setlistCandidate();
    const fromMenu = Boolean(target.closest(".bar-menu"));
    switch (action) {
      case "chords":
        this.toggleChords();
        break;
      case "transpose-down":
      case "transpose-up":
        await this.stepTranspose(action === "transpose-up" ? 1 : -1);
        await this.updateComplete;
        // A step taken in ⋮ leaves it open, on the same button.
        if (fromMenu) reopenMenu(this, action);
        else this.querySelector<HTMLElement>(`.song-actions .bar-stepper [data-action="${action}"]`)?.focus();
        break;
      case "set":
        await this.addSelectedToSetlist(true);
        break;
      case "add-to-set":
        // The set chosen in the title bar's list becomes active and the song goes in.
        if (!filename) return;
        if (!this.setlistMenuOpen) await this.toggleSetlistMenu();
        this.pendingSetlistSong = filename;
        break;
      case "favorite":
        if (filename) await this.toggleFavorite(filename);
        break;
      case "record":
        this.songMedia?.record();
        break;
      case "find-chords":
        this.openChords();
        break;
      case "copy":
        await this.copyWords();
        break;
      case "history":
        this.openHistory();
        break;
      case "edit":
        this.openEdit();
        break;
      case "delete":
        await this.deleteSong();
        break;
    }
  }

  // ── Chords, recordings and the words (shared with the song server) ────────

  private songHasChords(): boolean {
    return Boolean(this.currentSong?.parsed.sections.some((section) => section.lines.some(lineHasChords)));
  }

  private toggleChords() {
    this.showChords = !this.showChords;
    writePreference("console-chords", this.showChords ? "on" : null);
    if (this.showChords) this.exitAdhocEdit();
  }

  /**
   * How far the chords in the song pane are moved: the projection's
   * transpose for the song on screen (what the stage display shows), else
   * this view's own.
   */
  private displayTranspose(): number {
    if (this.selectedSongIsActive() && this.projection) return this.projection.transpose_semitones;
    return this.viewTranspose;
  }

  private async stepTranspose(delta: number) {
    if (this.selectedSongIsActive() && this.projection) {
      await this.transpose(delta);
      return;
    }
    let next = this.viewTranspose + delta;
    if (next > 11) next -= 12;
    if (next < -11) next += 12;
    this.viewTranspose = next;
  }

  /**
   * The song's history on the song server (the shared history sheet):
   * every version, what differs, and Restore, which saves the earlier text
   * as a new version through the usual save.
   */
  private openHistory() {
    const server = this.serverSong;
    const filename = this.currentFilename;
    const song = this.currentSong;
    if (!server || !filename || !song) return;
    openSongHistory(
      {
        canRestore: this.canAdhocEdit(),
        list: (songId) => api.listSongRevisions(songId),
        source: (songId, revisionId) => api.getSongRevision(songId, revisionId),
        restore: async (_songId, _currentRevisionId, chordpro) => {
          const current = this.currentFilename === filename ? this.currentSong : null;
          if (!current) throw new Error("Another song is open now; open this one again to restore it.");
          this.currentSong = await api.saveSong(filename, chordpro, current.content_hash);
          await this.refreshSongs();
        },
      },
      { id: server.song_id, title: (song.parsed.meta.title as string) || "Untitled" },
      () => undefined,
    );
  }

  /** The words alone, as the song server's Copy does: no labels, chords or comments. */
  private async copyWords() {
    if (!this.currentSong) return;
    const text = songText(prepareSong(this.currentSong.parsed.raw, 0));
    if (!text) {
      this.showToast("This song has no words to copy");
      return;
    }
    const copied = await copyText(text);
    this.showToast(copied ? "Words copied" : "The words could not be copied", copied ? "info" : "error");
  }

  /** A lyric line with its chords over the words, each chord a button (chord-viewer). */
  private renderChordLine(line: LyricLine) {
    const transpose = this.displayTranspose();
    return html`<div class="song-line with-chords">${chordSegments(line, transpose).map((segment) => html`<span class="seg">${segment.chord
      ? html`<button type="button" class="ch" data-chord=${segment.chord} aria-label="${segment.chord}, how to play it">${segment.chord}</button>`
      : html`<span class="ch"></span>`}<span class="ly">${segment.text || (segment.chord ? " " : "")}</span></span>`)}</div>`;
  }

  /**
   * Recordings and the YouTube video, as pills under the title (the shared
   * song-media module). The video works without a song server; recordings
   * come from it for songs of a server library. Kept across redraws, so a
   * recording playing goes on playing; mounted again when the song or its
   * text changes.
   */
  private async syncSongMedia() {
    const song = this.currentSong;
    const filename = this.currentFilename;
    const key = song && filename && !isWebResultId(filename) ? `${filename}\u0000${song.content_hash}` : "";
    if (key === this.songMediaKey) return;
    this.songMediaKey = key;
    this.songMedia?.cleanup();
    this.songMedia = null;
    this.mediaHolder.replaceChildren();
    this.mediaHolder.hidden = true;
    this.hasRecordings = true;
    if (!song || !filename || !key) {
      this.serverSong = null;
      return;
    }
    const serverSong = this.serverLibrary ? await api.songServerRef(filename).catch(() => null) : null;
    if (key !== this.songMediaKey) return;
    this.serverSong = serverSong;
    const recordings = serverSong
      ? desktopRecordings(this.canAdhocEdit())
      : { ...desktopRecordings(false), list: async () => [] };
    this.songMedia = mountSongMedia(
      recordings,
      { id: serverSong?.song_id ?? "", title: (song.parsed.meta.title as string) || "Untitled", chordpro: song.parsed.raw },
      this.mediaHolder,
      (has) => (this.hasRecordings = has),
    );
  }

  /**
   * The active set, in the title bar: its name (or "Choose a set"); a click
   * opens the list of sets to make another one active, or start a new one.
   */
  private renderActiveSetPicker() {
    const current = this.currentSetlist;
    const label = current ? `Active set: ${current.name}. Choose another set` : "Choose the active set";
    return html`<div class="toolbar-group setlist-anchor" role="group" aria-label="Active set">
      <button
        type="button"
        class="ghost compact toolbar-btn active-set-btn ${current ? "" : "attention"}"
        title=${label}
        aria-label=${label}
        aria-haspopup="dialog"
        aria-expanded=${this.setlistMenuOpen ? "true" : "false"}
        aria-controls="setlist-menu"
        @click=${() => void this.toggleSetlistMenu()}
      >${icon("sets", 16)}<span class="active-set-name">${current?.name ?? "Choose a set"}</span>${icon("down", 14)}</button>
      ${this.setlistMenuOpen ? this.renderSetlistMenu() : nothing}
    </div>`;
  }

  private renderSetlistMenu() {
    const pending = this.pendingSetlistSong;
    return html`
      <div
        class="setlist-menu active-set-menu"
        id="setlist-menu"
        role="dialog"
        aria-labelledby=${this.setlists.length ? "setlist-menu-heading" : "new-setlist-label"}
        @focusout=${this.onSetlistMenuFocusOut}
      >
        ${this.setlists.length
          ? html`<div class="setlist-menu-heading" id="setlist-menu-heading">${pending ? "Add to which set?" : "Active set"}</div>
            <div class="setlist-menu-list" role="group" aria-labelledby="setlist-menu-heading">
              ${this.setlists.map((setlist) => {
                const active = this.currentSetlist?.id === setlist.id;
                return html`
                  <button
                    type="button"
                    aria-pressed=${active ? "true" : "false"}
                    class="setlist-menu-item ${active ? "checked current" : ""}"
                    @click=${() => void this.pickActiveSet(setlist)}
                  >
                    <span class="setlist-menu-check">${active ? icon("check", 14) : nothing}</span>
                    <span class="setlist-menu-name">${setlist.name}</span>
                    <span class="setlist-menu-count"
                      >${setlist.items.length}<span class="visually-hidden">
                        ${setlist.items.length === 1 ? "song" : "songs"}</span
                      ></span
                    >
                  </button>
                `;
              })}
              ${this.currentSetlist && !pending
                ? html`<button type="button" class="setlist-menu-item" @click=${() => void this.pickActiveSet(null)}>
                    <span class="setlist-menu-check"></span><span class="setlist-menu-name">No active set</span><span></span>
                  </button>`
                : nothing}
            </div>`
          : nothing}
        <form
          class="setlist-menu-new"
          @submit=${(event: Event) => {
            event.preventDefault();
            void this.createActiveSet();
          }}
        >
          <label class="setlist-menu-label" id="new-setlist-label" for="new-setlist-name">New set</label>
          <div class="setlist-menu-new-row">
            <input
              id="new-setlist-name"
              type="text"
              autocomplete="off"
              spellcheck="false"
              .value=${this.newSetlistName}
              @input=${(e: Event) => (this.newSetlistName = (e.target as HTMLInputElement).value)}
              @keydown=${(e: KeyboardEvent) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  this.closeSetlistMenu(true);
                }
              }}
            />
            <button type="submit" class="primary compact toolbar-btn" title=${pending ? "Create the set and add this song" : "Create the set and make it active"}>
              ${icon("plus", 14)}<span>Create</span>
            </button>
          </div>
        </form>
      </div>
    `;
  }

  private renderSongPaneSaveButton() {
    if (!this.currentFilename || !isWebResultId(this.currentFilename) || !this.webSearchEnabled) {
      return nothing;
    }
    return html`
      <button
        type="button"
        class="secondary compact song-pane-save"
        @click=${() => this.saveWebResult()}
      >
        Save to library
      </button>
    `;
  }

  /** Correction buttons on the title row, while a line is being corrected or has changed. */
  private renderAdhocEditBar() {
    const editing = this.adhocEditingBlockKey != null;
    const changed = hasPendingEdits(this.adhocPendingEdits);
    if (!editing && !changed) return nothing;
    // mousedown would move focus out of the line first and re-render the row.
    const keepFocus = (event: Event) => event.preventDefault();
    return html`
      <div class="adhoc-edit-bar" role="group" aria-label="Corrections">
        ${changed
          ? html`
              <button type="button" class="ghost compact" @mousedown=${keepFocus} @click=${() => this.discardAdhocEdits()}>
                Discard
              </button>
              ${this.canAdhocEdit()
                ? html`<button
                    type="button"
                    class="primary compact"
                    title="Save corrections (Enter)"
                    @mousedown=${keepFocus}
                    @click=${() => { this.exitAdhocEdit(); void this.saveAdhocEdits(); }}
                  >Save corrections</button>`
                : nothing}
            `
          : html`<button type="button" class="ghost compact" @mousedown=${keepFocus} @click=${() => this.exitAdhocEdit()}>
              Done
            </button>`}
      </div>
    `;
  }

  private renderSongSecondaryMeta() {
    if (!this.currentSong) return nothing;
    if (this.currentFilename && isWebResultId(this.currentFilename)) {
      const candidate = this.webResults[webResultIndex(this.currentFilename)];
      if (!candidate) return nothing;
      return html`<div class="song-meta-bar">${candidate.artist ? `${candidate.artist} · ` : ""}${candidate.source_name} · Found online</div>`;
    }
    const meta = this.currentSong.parsed.meta;
    const parts: string[] = [];
    if (meta.category) parts.push(String(meta.category));
    if (meta.ccli) parts.push(`CCLI ${meta.ccli}`);
    if (!parts.length) return nothing;
    return html`<div class="song-meta-bar">${parts.join(" · ")}</div>`;
  }

  private renderSongContent() {
    if (!this.currentSong) {
      return html`<p class="empty-state">
        Choose a song from the library to view the full lyrics here.
      </p>`;
    }
    const performanceSections = buildPerformanceSections(this.currentSong.parsed.sections);
    if (!performanceSections.length) {
      return html`<p class="empty-state">This song has no parsed content.</p>`;
    }
    const blocks = buildPreviewStanzaBlocksFromSections(performanceSections);
    if (this.isProjectionActive() && this.selectedSongIsActive()) {
      return this.renderStanzaPerformanceContent(performanceSections, blocks);
    }
    return this.renderFlatPerformanceContent(performanceSections);
  }

  private lineBlockKeys(sectionIndex: number, lines: LyricLine[]): (string | null)[] {
    const keys: (string | null)[] = [];
    let stanzaInSection = 0;
    let inStanza = false;

    for (const line of lines) {
      if (lineIsBlank(line)) {
        if (inStanza) {
          stanzaInSection += 1;
          inStanza = false;
        }
        keys.push(null);
        continue;
      }
      if (!inStanza) inStanza = true;
      keys.push(stanzaBlockKey(sectionIndex, stanzaInSection));
    }
    return keys;
  }

  private renderFlatPerformanceContent(
    performanceSections: ReturnType<typeof buildPerformanceSections>,
  ) {
    const canEdit = this.canAdhocEdit();
    return performanceSections.map((section, sectionIndex) => {
      const blockKeys = this.lineBlockKeys(sectionIndex, section.lines);
      return html`
        <section class="song-section ${section.kind}">
          <h2 class="song-section-label">${section.label}</h2>
          ${section.lines.map((line, lineIndex) => {
            const provenance = section.lineProvenance[lineIndex];
            if (!provenance || lineIsBlank(line)) return nothing;
            return this.renderInteractiveLyricLine(line, provenance, blockKeys[lineIndex]!, canEdit);
          })}
        </section>
      `;
    });
  }

  /**
   * Index of each preview block's stanza among the projected stanzas (its
   * number key minus one), or null for blocks that are not projected (intro,
   * interlude).
   */
  private projectedStanzaIndices(
    performanceSections: ReturnType<typeof buildPerformanceSections>,
    blocks: PreviewStanzaBlock[],
  ): (number | null)[] {
    let next = 0;
    return blocks.map((block) => {
      const kind = performanceSections[block.sectionIndex]?.kind;
      return kind === "intro" || kind === "interlude" ? null : next++;
    });
  }

  /**
   * Stanza view while projecting: each stanza has its number key on the left;
   * clicking another stanza shows it, and clicking a line of the stanza on
   * screen puts the caret there to correct it.
   */
  private renderStanzaPerformanceContent(
    performanceSections: ReturnType<typeof buildPerformanceSections>,
    blocks: PreviewStanzaBlock[],
  ) {
    const markers = buildStanzaMarkers(this.projection!.slides);
    const activeMarker = activeStanzaIndex(markers, this.projection!.current_index);
    const stanzaIndices = this.projectedStanzaIndices(performanceSections, blocks);
    const canEdit = this.canAdhocEdit();

    return performanceSections.map((section, sectionIndex) => {
      const sectionBlocks = blocks
        .map((block, index) => ({ block, index }))
        .filter(({ block }) => block.sectionIndex === sectionIndex);
      if (!sectionBlocks.length) return nothing;

      return html`
        <section class="song-section ${section.kind}">
          <h2 class="song-section-label">${section.label}</h2>
          ${sectionBlocks.map(({ block, index }) => {
            const blockKey = stanzaBlockKey(sectionIndex, block.stanzaIndexInSection);
            const stanza = stanzaIndices[index];
            const isActive = stanza != null && stanza === activeMarker;
            const slideIndex = stanza != null ? markers[stanza]?.slideIndices[0] : undefined;
            const editable = canEdit && isActive;

            return html`
              <div
                class="song-stanza ${isActive ? "active" : ""} ${editable ? "editable" : ""}"
                aria-current=${isActive ? "true" : nothing}
                @click=${(event: Event) => {
                  if (slideIndex == null) return;
                  if (editable && (event.target as HTMLElement).closest(".song-lyric-editable")) return;
                  // A chord shows how to play it; it does not change the stanza on screen.
                  if ((event.target as HTMLElement).closest("button.ch")) return;
                  void this.jumpToStanza(slideIndex);
                }}
              >
                ${stanza != null
                  ? html`<span class="stanza-key" aria-hidden="true" title="Press ${stanza + 1} to show this stanza">${stanza + 1}</span>`
                  : nothing}
                ${block.lines.map((line, lineIndex) => {
                  const provenance = block.lineProvenance[lineIndex];
                  if (!provenance || lineIsBlank(line)) return nothing;
                  return this.renderInteractiveLyricLine(line, provenance, blockKey, editable);
                })}
              </div>
            `;
          })}
        </section>
      `;
    });
  }

  /**
   * The order the stanzas are sung in, beside the song while it is on
   * screen: the arrow keys follow it. Each step names its stanza number and
   * first words; the one on screen is marked, and a click shows a step.
   */
  private renderStanzaOrder() {
    const projection = this.projection;
    if (!this.isProjectionActive() || !this.selectedSongIsActive() || !projection?.order?.length) {
      return nothing;
    }
    const markers = buildStanzaMarkers(projection.slides);
    const numberOf = new Map(markers.map((marker, index) => [marker.stanzaIndex, index]));
    const position = projection.order_position ?? 0;
    return html`
      <nav class="stanza-order" aria-label="Order">
        <h2 class="stanza-order-title">Order</h2>
        <ol>
          ${projection.order.map((stanzaIndex, step) => {
            const number = numberOf.get(stanzaIndex);
            if (number == null) return nothing;
            const marker = markers[number];
            const label = projection.slides[marker.slideIndices[0]]?.section_label ?? "";
            const firstLine = marker.lines.find((line) => line.text.trim())?.text ?? "";
            const current = step === position;
            return html`
              <li>
                <button
                  type="button"
                  class="stanza-order-step ${current ? "current" : ""} ${step < position ? "done" : ""}"
                  aria-current=${current ? "step" : nothing}
                  title=${firstLine}
                  @click=${() => this.showOrderPosition(step)}
                >
                  <span class="stanza-order-key">${number + 1}</span>
                  <span class="stanza-order-text">
                    <span class="stanza-order-label">${label}</span>
                    <span class="stanza-order-line">${firstLine}</span>
                  </span>
                </button>
              </li>
            `;
          })}
        </ol>
      </nav>
    `;
  }

  /**
   * One lyric line. Where it may be corrected it is editable text: a click
   * puts the caret where it lands, with no other change to how it looks.
   * `live` leaves the text alone while it matches what is typed, so the caret
   * never jumps.
   */
  private renderInteractiveLyricLine(
    line: LyricLine,
    provenance: { sectionIndex: number; lineIndex: number },
    blockKey: string,
    canEdit: boolean,
  ) {
    // With the chords showing, a line reads like the song server's reader;
    // corrections are made with the chords hidden.
    if (this.showChords && this.songHasChords()) return this.renderChordLine(line);
    const text = this.displayLineText(provenance, line.text);
    if (!canEdit) {
      return html`<div class="song-line"><div class="song-lyrics">${text || "\u00a0"}</div></div>`;
    }
    return html`<div class="song-line"><div
      class="song-lyrics song-lyric-editable"
      contenteditable="plaintext-only"
      spellcheck="false"
      .textContent=${live(text)}
      @focus=${() => { this.adhocEditingBlockKey = blockKey; }}
      @blur=${() => { if (this.adhocEditingBlockKey === blockKey) this.adhocEditingBlockKey = null; }}
      @input=${(event: Event) => this.onAdhocLineInput(provenance, line.text, event)}
      @keydown=${this.onAdhocLineKeydown}
    ></div></div>`;
  }

  private audienceDisplayOptions(): SelectOption[] {
    return [
      { value: "", label: "Primary display" },
      { value: SIMULATED_DISPLAY_ID, label: "Simulated display (window)" },
      ...this.displays.map((display) => ({ value: display.id, label: display.label })),
    ];
  }

  private stageDisplayOptions(): SelectOption[] {
    return [
      { value: "", label: "Default window" },
      { value: SIMULATED_DISPLAY_ID, label: "Simulated display (window)" },
      ...this.displays.map((display) => ({ value: display.id, label: display.label })),
    ];
  }

  private settingMatches(section: (typeof SETTINGS_SECTIONS)[number], query: string): boolean {
    const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const haystack = `${section.label} ${section.keywords}`.toLocaleLowerCase();
    return terms.every((term) => haystack.includes(term));
  }

  private selectSettingsSection(section: SettingsSectionId) {
    this.activeSettingsSection = section;
    this.settingsQuery = "";
  }

  private renderSettingsSection(id: SettingsSectionId): TemplateResult {
    const folderLabel = this.libraryStatus?.songs_folder ?? "No folder selected";
    const title = SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Settings";
    let content: TemplateResult;

    switch (id) {
      case "library":
        content = html`
          <p class="settings-hint">${this.serverLibrary
            ? "Using a read-only offline replica from your church server."
            : "Using ordinary ChordPro files from a folder on this computer."}</p>
          <p class="settings-path">${folderLabel}</p>
          <div class="settings-actions">
            <button class="secondary" @click=${() => this.pickFolder()}>Use local songs folder</button>
            <button class="secondary" ?disabled=${Boolean(this.serverLibrary)} @click=${() => this.runImportMdb()}>Import MDB</button>
            <button class="ghost" @click=${() => this.rescan()}>Rescan library</button>
            <button class="ghost" @click=${() => this.openDuplicateReview()}>Review possible duplicates</button>
          </div>
          <label class="settings-check">
            <input type="checkbox" .checked=${this.showSongNumbers} @change=${(e: Event) => this.onShowSongNumbersChange((e.target as HTMLInputElement).checked)} />
            <span>Show song numbers in the song list</span>
          </label>`;
        break;
      case "server":
        content = this.serverLibrary
          ? html`
              <p class="settings-path">${this.serverLibrary.url}</p>
              <p class="settings-hint">${this.serverLibrary.song_count} songs cached · Last synchronized ${this.formatServerSyncTime(this.serverLibrary.last_synced_at)}</p>
              <div class="settings-actions">
                <button class="primary" ?disabled=${this.serverSyncing} @click=${() => this.syncServerLibrary()}>${this.serverSyncing ? "Synchronizing…" : "Synchronize library"}</button>
                <button class="ghost" ?disabled=${this.serverSyncing} @click=${() => this.disconnectServerLibrary()}>${this.lastLocalSongsFolder ? "Return to local library" : "Disconnect"}</button>
              </div>
              ${this.renderServerSyncProgress()}
              <p class="settings-hint settings-note">Synchronization adds exact local-only songs from the remembered local folder, then downloads the complete server library. Projection and browsing continue from the cache when the server is offline.</p>
              <p class="settings-hint settings-note">Setlists are the church's shared sets: changes here are sent to the server, and songs and sets changed on a phone arrive at once, also on the projector. If a set was changed elsewhere at the same time, your version is kept as a copy.</p>
              <label class="settings-check"><input type="checkbox" .checked=${this.serverRemoteEnabled} @change=${(e: Event) => this.onServerRemoteChange((e.target as HTMLInputElement).checked)} /><span>Allow remote control through the song server</span></label>
              <p class="settings-hint">Leaders signed in to the song server can change slides, blank the screen and project songs from their phones, from anywhere. This PC stays in charge: everything also works without the server.</p>
              ${this.renderRoomSettings()}`
          : this.renderServerConnect();
        break;
      case "vsb":
        content = this.vsbSync
          ? html`
              <p class="settings-path">${this.vsbSync.mdb_path}</p>
              <p class="settings-hint">${this.vsbSync.last_synced_at
                ? `Last synchronized ${this.formatServerSyncTime(this.vsbSync.last_synced_at)} · ${this.vsbSync.last_summary ?? ""}`
                : "Not synchronized yet"}</p>
              ${this.vsbSync.last_error ? html`<p class="settings-hint settings-error">${this.vsbSync.last_error}</p>` : nothing}
              <div class="settings-actions">
                <button class="primary" ?disabled=${this.vsbSyncing} @click=${() => this.syncVsbNow()}>${this.vsbSyncing ? "Synchronizing…" : "Synchronize now"}</button>
                <button class="secondary" ?disabled=${this.vsbSyncing} @click=${() => this.linkVsbDatabase()}>Link another database</button>
                <button class="ghost" ?disabled=${this.vsbSyncing} @click=${() => this.unlinkVsbDatabase()}>Unlink</button>
              </div>
              <p class="settings-hint settings-note">Changes flow both ways at start-up, every minute when either side changed, and when you press Synchronize. A song edited on both sides keeps the Psalm150 version. The database is backed up before every write (the last 10 copies are kept).${this.serverLibrary ? " With a song server, VSB changes are sent to the server (a song edited there in the meantime keeps the server version), and syncing waits while something is projected." : ""}</p>`
          : html`
              <p class="settings-hint">Keep a Visual Song Book database and this library in step: songs added, edited or deleted on one side follow on the other. Works with a local songs folder and with a song server library.</p>
              <button class="primary" @click=${() => this.linkVsbDatabase()}>Link VSB database…</button>
              <p class="settings-hint settings-note">Writing to VSB uses the Microsoft Access Database Engine (64-bit), included with Office. Without it, VSB changes still reach Psalm150.</p>`;
        break;
      case "projection":
        content = html`
          <div class="settings-displays">
            <span class="settings-row-label" id="audience-display-label">Congregation</span>
            <psa150-select labelledby="audience-display-label" .options=${this.audienceDisplayOptions()} .value=${this.audienceMonitor} @psa150-change=${(e: CustomEvent<string>) => this.onAudienceMonitorChange(e.detail)}></psa150-select>
            <label class="settings-switch" title="When a display is connected, show the words on it"><input type="checkbox" role="switch" .checked=${this.autoSelectDisplay} @change=${(e: Event) => this.onAutoSelectDisplayChange((e.target as HTMLInputElement).checked)} /><span class="settings-switch-track" aria-hidden="true"></span><span>Auto-select new display</span></label>
            <span class="settings-row-label" id="stage-display-label">Stage</span>
            <psa150-select labelledby="stage-display-label" .options=${this.stageDisplayOptions()} .value=${this.stageMonitor} @psa150-change=${(e: CustomEvent<string>) => this.onStageMonitorChange(e.detail)}></psa150-select>
            <span class="settings-row-label" id="footer-size-label" title="Song number, key and stanza count at the foot of the screen">Footer text</span>
            <psa150-select labelledby="footer-size-label" .options=${FOOTER_SIZES.map((size) => ({ value: String(size.value), label: size.label }))} .value=${String(this.footerSize)} @psa150-change=${(e: CustomEvent<string>) => this.onFooterSizeChange(e.detail)}></psa150-select>
          </div>
          <label class="settings-check"><input type="checkbox" .checked=${this.projectToStage} @change=${(e: Event) => this.onProjectToStageChange((e.target as HTMLInputElement).checked)} /><span>Also show stage window when projecting (musician chords)</span></label>
          <label class="settings-check"><input type="checkbox" .checked=${this.readOnly} ?disabled=${Boolean(this.serverLibrary)} @change=${(e: Event) => this.onReadOnlyChange((e.target as HTMLInputElement).checked)} /><span>Read-only library (prevent edits and deletes)</span></label>`;
        break;
      case "search":
        content = html`<label class="settings-check"><input type="checkbox" .checked=${this.webSearchEnabled} @change=${(e: Event) => this.onWebSearchEnabledChange((e.target as HTMLInputElement).checked)} /><span>Offer to search online when no songs match</span></label>`;
        break;
      case "remote":
        content = html`
          <label class="settings-check"><input type="checkbox" .checked=${Boolean(this.remoteStatus?.running)} @change=${(e: Event) => this.onRemoteEnabledChange((e.target as HTMLInputElement).checked)} /><span>Let a phone on the network (Wi-Fi or Tailscale) change slides</span></label>
          ${this.remoteStatus?.running ? html`<p class="settings-path">On the phone, open http://&lt;this PC&gt;:${this.remoteStatus.port}/ · PIN ${this.remoteStatus.pin}</p>` : nothing}`;
        break;
      case "reports":
        content = html`<div class="settings-actions"><button class="secondary" @click=${() => this.printSongbook()}>Print songbook HTML</button><button class="secondary" @click=${() => this.exportCcli()}>Export CCLI CSV</button></div>`;
        break;
      case "shortcuts":
        content = html`
          <p class="settings-hint" id="shortcut-hint">Click a shortcut, then press the new keys. Esc cancels, Backspace removes it, Tab leaves it as it was.</p>
          <div class="shortcut-list">
            ${SHORTCUT_ACTIONS.map(({ id, label }) => {
              const recording = this.recordingShortcut === id;
              return html`
                <div class="shortcut-row ${recording ? "recording" : ""}">
                  <span class="shortcut-label" id="shortcut-label-${id}">${label}</span>
                  <button
                    type="button"
                    class="shortcut-key"
                    id="shortcut-key-${id}"
                    aria-labelledby="shortcut-label-${id} shortcut-key-${id}"
                    aria-describedby="shortcut-hint"
                    aria-pressed=${recording ? "true" : "false"}
                    @click=${() => {
                      this.shortcutError = null;
                      this.recordingShortcut = recording ? null : id;
                    }}
                  >${recording ? "Press keys…" : formatCombo(this.shortcuts[id])}</button>
                </div>
              `;
            })}
          </div>
          <div role="alert">${this.shortcutError ? html`<p class="settings-hint settings-error">${this.shortcutError}</p>` : nothing}</div>
          <div class="settings-actions">
            <button class="ghost" @click=${() => this.resetShortcuts()}>Reset to defaults</button>
          </div>
          <label class="settings-check">
            <input type="checkbox" .checked=${this.stanzaNumberKeys} @change=${(e: Event) => this.onStanzaNumberKeysChange((e.target as HTMLInputElement).checked)} />
            <span>Number keys <kbd>1</kbd>–<kbd>9</kbd> jump to a stanza while projecting</span>
          </label>
          <h4 class="shortcut-fixed-heading">Fixed keys</h4>
          <div class="shortcuts">
            <span><kbd>Enter</kbd> project</span><span><kbd>↑</kbd> <kbd>↓</kbd> songs, or stanzas while projecting</span>
            ${this.stanzaNumberKeys ? html`<span><kbd>1</kbd>–<kbd>9</kbd> jump to stanza; type <kbd>10</kbd>, <kbd>11</kbd>… quickly</span>` : nothing}
            <span><kbd>#</kbd> in search: pick a key</span><span><kbd>Esc</kbd> close projection</span>
            <span><kbd>Ctrl</kbd> + <kbd>E</kbd> search</span>
            <span><kbd>Ctrl</kbd> + <kbd>1</kbd>–<kbd>4</kbd> Search, Setlist, History, Favourites</span>
          </div>`;
        break;
    }

    return html`<section class="settings-section" id="settings-${id}"><h3>${title}</h3>${content}</section>`;
  }

  private renderSettingsContent(): TemplateResult {
    const query = this.settingsQuery.trim();
    const matchingSections = SETTINGS_SECTIONS.filter((section) => this.settingMatches(section, query));
    const sectionsToRender = query
      ? matchingSections.map((section) => section.id)
      : [this.activeSettingsSection];

    return html`
      <div class="settings-layout">
        <aside class="settings-nav" aria-label="Settings categories">
          <label class="settings-search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"></circle><path d="m16 16 4 4"></path></svg>
            <input type="search" aria-label="Find a setting" placeholder="Find a setting" .value=${this.settingsQuery} @input=${(event: Event) => (this.settingsQuery = (event.target as HTMLInputElement).value)} />
            ${query ? html`<button type="button" aria-label="Clear settings search" @click=${() => (this.settingsQuery = "")}>×</button>` : nothing}
          </label>
          <span class="settings-nav-label">Settings</span>
          <nav>
            ${SETTINGS_SECTIONS.map((section) => html`
              <button class="${!query && this.activeSettingsSection === section.id ? "active" : ""}" type="button" aria-current=${!query && this.activeSettingsSection === section.id ? "true" : nothing} @click=${() => this.selectSettingsSection(section.id)}>
                <span class="settings-nav-icon" aria-hidden="true">${section.icon}</span>${section.label}
                ${query && this.settingMatches(section, query) ? html`<span class="settings-match" aria-hidden="true">•</span><span class="visually-hidden">(matches)</span>` : nothing}
              </button>`)}
          </nav>

        </aside>
        <p class="visually-hidden" role="status">${query
          ? `${matchingSections.length} ${matchingSections.length === 1 ? "section matches" : "sections match"}`
          : ""}</p>
        <div class="settings-panel">
          ${query ? html`<div class="settings-results-heading"><span>Search results</span><strong>${matchingSections.length} ${matchingSections.length === 1 ? "section" : "sections"} match “${query}”</strong></div>` : nothing}
          ${sectionsToRender.length ? sectionsToRender.map((id) => this.renderSettingsSection(id)) : html`<div class="settings-empty"><strong>No matching settings</strong><span>Try terms like “display”, “songs”, “remote”, or “import”.</span></div>`}
        </div>
      </div>`;
  }

  /**
   * Chords from the web: search, the versions found (by how many of the
   * song's lines they cover), the key, and the song's own words with the
   * chosen chords. Nothing is saved before Save chords.
   */
  private renderChordsContent(): TemplateResult {
    const found = this.chordsFound;
    const match = this.chordsOpen ? this.chordsMatch() : null;
    return html`<div class="chords-dialog">
      <form
        class="chords-search"
        @submit=${(event: Event) => {
          event.preventDefault();
          void this.searchChords();
        }}
      >
        <input
          type="search"
          aria-label="Search online for"
          autocomplete="off"
          spellcheck="false"
          .value=${this.chordsQuery}
          @input=${(event: Event) => (this.chordsQuery = (event.target as HTMLInputElement).value)}
        />
        <button type="submit" class="secondary compact" ?disabled=${this.chordsSearching}>Search</button>
      </form>
      <div class="chords-body scroll-region">${this.chordsSearching
        ? html`<p class="chords-status" role="status">Searching chord sites… This takes a few seconds.</p>`
        : !found
          ? nothing
          : !found.some((item) => item.match.matched)
            ? html`<p class="chords-status" role="status">
                ${found.length
                  ? "No chords fit these words. Try the original title, or a line from the song."
                  : "Nothing found online. Try the full title, or a line from the lyrics."}
              </p>`
            : html`
                <div class="chords-sources" role="radiogroup" aria-label="Version to take the chords from">
                  ${found.map(({ candidate, match: m }, index) => html`
                    <button
                      type="button"
                      role="radio"
                      class="chords-source ${index === this.chordsChosen ? "on" : ""}"
                      aria-checked=${index === this.chordsChosen ? "true" : "false"}
                      ?disabled=${!m.matched}
                      @click=${() => (this.chordsChosen = index)}
                    >
                      <span class="chords-source-title">${candidate.title}</span>
                      <span class="chords-source-meta">${[candidate.artist, candidate.source_name].filter(Boolean).join(" · ")}</span>
                      <span class="chords-source-count">${m.matched} of ${m.lines} lines</span>
                    </button>
                  `)}
                </div>
                ${match ? this.renderChordsPreview(match) : nothing}
              `}</div>
    </div>`;
  }

  private renderChordsPreview(match: ChordMatch) {
    const source = this.chordsFound![this.chordsChosen].candidate;
    const { songKey, onlineKey } = match;
    const steps = songKey && onlineKey ? keySteps(onlineKey, songKey) ?? 0 : 0;
    const option = (value: KeyChoice, label: string) => html`<button
      type="button"
      role="radio"
      class="chords-key-option ${this.chordsKeyChoice === value ? "on" : ""}"
      aria-checked=${this.chordsKeyChoice === value ? "true" : "false"}
      @click=${() => (this.chordsKeyChoice = value)}
    >${label}</button>`;
    const key = !onlineKey
      ? html`<p class="chords-note">The key of these chords cannot be told, so they are kept as written${songKey ? html`. Check that they fit the song's key, <strong>${songKey}</strong>` : nothing}.</p>`
      : !songKey
        ? html`<p class="chords-note">The song has no key yet. It gets <strong>${onlineKey}</strong>, the key these chords are in.</p>`
        : !steps
          ? html`<p class="chords-note">The chords are in the song's key, <strong>${songKey}</strong>.</p>`
          : html`<p class="chords-note">The song is in <strong>${songKey}</strong>, these chords are in <strong>${onlineKey}</strong>.</p>
              <div class="chords-key-choice" role="radiogroup" aria-label="Key to save the song in">
                ${option("song", `Keep ${songKey} (chords ${steps > 0 ? `+${steps}` : steps})`)}
                ${option("online", `Change the song to ${onlineKey}`)}
              </div>`;
    return html`
      <div class="chords-summary">
        <p>
          <strong>Chords on ${match.matched} of ${match.lines} lines</strong>, from
          <a href=${source.source_url} target="_blank" rel="noopener noreferrer">${source.source_name}</a>.
          ${match.matched < match.lines ? "Lines without a match get no chords. " : ""}Your words stay as they are.
        </p>
        <button type="button" class="primary compact" ?disabled=${this.chordsSaving} @click=${() => this.saveChords()}>
          Save chords
        </button>
        <div class="chords-key">${key}</div>
      </div>
      <div class="chords-preview">${this.renderChordProPreview(match.chordpro)}</div>
    `;
  }

  /** ChordPro as a musician reads it: section labels, chords above the words. */
  private renderChordProPreview(chordpro: string) {
    return chordpro.split(/\r?\n/).map((raw) => {
      const line = raw.trim();
      const directive = /^\{\s*([A-Za-z_][\w-]*)\s*(?::\s*(.*?))?\s*\}$/.exec(line);
      if (directive) {
        const name = directive[1].toLowerCase();
        const value = (directive[2] ?? "").replace(/^label\s*=\s*"?([^"]*)"?$/i, "$1");
        const kind = /^start_of_(.+)$/.exec(name)?.[1] ?? (name === "soc" ? "chorus" : name === "sov" ? "verse" : name === "sob" ? "bridge" : null);
        if (kind) return html`<h3 class="chords-preview-label">${value || kind.replace(/_/g, " ")}</h3>`;
        if (/^(c|comment|comment_italic|ci|comment_box|cb)$/.test(name) && value) return html`<p class="chords-preview-comment">${value}</p>`;
        return nothing;
      }
      if (!line || line.startsWith("#")) return line ? nothing : html`<div class="chords-preview-gap"></div>`;
      const lyric = parseLyric(raw);
      if (!lyric.chords.length) return html`<p class="chords-preview-line">${lyric.text}</p>`;
      const starts = [0, ...lyric.chords.map((chord) => chord.pos)];
      const pieces = starts.map((start, index) => ({
        chord: index ? lyric.chords[index - 1].name : "",
        text: lyric.text.slice(start, starts[index + 1] ?? lyric.text.length),
      })).filter((piece, index) => index || piece.text);
      return html`<p class="chords-preview-line with-chords">${pieces.map((piece) => html`<span class="chords-seg"><span class="chords-seg-chord">${piece.chord}</span><span class="chords-seg-text">${piece.text || (piece.chord ? "\u00a0" : "")}</span></span>`)}</p>`;
    });
  }

  private editorHeading(): string {
    if (this.editorKind === "new") return "New song";
    if (this.editorKind === "web") return "Add song";
    return `Edit ${(this.currentSong?.parsed.meta.title as string) || "song"}`;
  }

  private renderImportContent(): TemplateResult {
    const total = Math.max(this.importTotal, 1);
    const pct = this.importTotal > 0 ? Math.round((this.importCurrent / total) * 100) : 0;
    return html`
      <p>Converting songs from the MDB file into ChordPro files.</p>
      <div
        class="progress-track"
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow=${this.importTotal > 0 ? pct : nothing}
      >
        <div class="progress-fill" style="width: ${pct}%"></div>
      </div>
      <div class="progress-meta">
        <span>${this.importTotal > 0 ? `${this.importCurrent} / ${this.importTotal} songs` : "Reading songbook…"}</span>
        <span>${this.importTotal > 0 ? `${pct}%` : "…"}</span>
      </div>
      <div class="progress-song">${this.importSong || "Preparing…"}</div>
      <div class="modal-actions">
        <button
          class="secondary"
          type="button"
          @click=${() => {
            void api.cancelImport();
            this.importSong = "Cancelling…";
          }}
        >
          Cancel
        </button>
      </div>
    `;
  }

  private renderImportReportContent(): TemplateResult {
    const report = this.importReport;
    if (!report) return html`<p>No import report is available.</p>`;
    return html`
      <p>${this.formatImportReport(report)}</p>
      <div class="import-report-list scroll-region">
        ${report.files.map(
          (file) => html`
            <div class="import-report-row ${file.status}">
              <span class="import-report-status">${file.status}</span>
              <strong>${file.filename ?? file.title}</strong>
              ${file.reason ? html`<span>${file.reason}</span>` : nothing}
            </div>
          `,
        )}
      </div>
    `;
  }
}

function isContentEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.isContentEditable;
}

/** A control that Enter activates by itself, so Enter must not also project. */
function isActivatableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest(
      'button, a[href], summary, [role="button"], [role="combobox"], [role="option"], [role="menuitem"], [role="separator"]',
    ) !== null
  );
}

function isTextEntryTarget(
  target: EventTarget | null,
): target is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable; the choice just is not remembered.
  }
}

function localIsoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today in the PC's short date format (e.g. 23.09.26 with Norwegian settings). */
async function defaultSetlistName(): Promise<string> {
  const fromSystem = await api.formatShortDate().catch(() => null);
  return fromSystem || new Intl.DateTimeFormat(undefined, { dateStyle: "short" }).format(new Date());
}

function syntheticRow(id: number, filename: string, title: string): SongRow {
  return {
    id,
    filename,
    title,
    title_sort: title.toUpperCase(),
    song_num: null,
    key: null,
    category: null,
    tags: null,
    ccli: null,
    modified_at: null,
    favorite: false,
  };
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

customElements.define("psa150-app", Psa150App);

declare global {
  interface HTMLElementTagNameMap {
    "psa150-app": Psa150App;
  }
}
