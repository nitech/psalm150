/**
 * Songs found online, wherever songs are searched: the song list, a set's
 * search, Add songs and the remote's Project a song. Tapping one only shows
 * it (`#/songs/online/N`); it goes into the library only when the leader
 * asks for that on its page: Add to library, or Edit before adding.
 */
import { announce, setTitle } from "../../../shared/songs/a11y.ts";
import { t, tn } from "../../../shared/songs/i18n.ts";
import { ApiError } from "../api.ts";
import { emptyState, pageHead, type AppContext, type Cleanup } from "../context.ts";
import { icon } from "../icons.ts";
import { prepareSong, readReaderOptions, renderSongBody } from "../song-render.ts";
import type { OnlineSong } from "../types.ts";
import { errorMessage, escapeHtml, showToast } from "../ui.ts";

/** Searches at least this long may look online. */
export const ONLINE_MIN_CHARS = 3;

const STORE = "psalm150-online-songs";

/** The songs a search found last, and the screen it was on (Back from a song's page). */
interface Found {
  query: string;
  songs: OnlineSong[];
  back: string;
}

function readFound(): Found | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Found | null;
    return value && Array.isArray(value.songs) ? value : null;
  } catch {
    return null;
  }
}

/** Kept for this tab, so a song's page still opens after a reload. */
export function keepFound(query: string, songs: OnlineSong[], back = location.hash || "#/songs"): void {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ query, songs, back }));
  } catch {
    // Storage full or off: the links work until the tab is closed.
  }
  memory = { query, songs, back };
}

let memory: Found | null = null;

function found(): Found | null {
  return memory ?? (memory = readFound());
}

/** What a search for `query` found before, to show again on coming back. */
export function foundBefore(query: string): OnlineSong[] | null {
  const last = found();
  return last && last.query === query ? last.songs : null;
}

export function onlineSongHref(index: number): string {
  return `#/songs/online/${index}`;
}

/** The rows of songs found online: each opens the song to look at, nothing more. */
export function onlineRows(songs: OnlineSong[]): string {
  return songs.map((song, index) => `<li><a class="list-row" href="${onlineSongHref(index)}" data-online-song="${index}">
    <span class="row-main"><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml([song.artist, song.source_name].filter(Boolean).join(" · "))}</small></span>${icon("next")}
  </a></li>`).join("");
}

/** A song found online, waiting in the New song editor to be checked and saved. */
let draft: OnlineSong | null = null;

/** The editor takes the song once ("Edit before adding"). */
export function takeOnlineDraft(): OnlineSong | null {
  const song = draft;
  draft = null;
  return song;
}

/** A song found online, to look at; added only when asked. */
export async function onlineSong(ctx: AppContext, [indexParam]: string[]): Promise<Cleanup | void> {
  const last = found();
  const song = last?.songs[Number(indexParam)];
  const back = last?.back ?? "#/songs";
  if (!song) {
    setTitle(t("Found online"), t("Songs"));
    ctx.main.innerHTML = `${pageHead({ title: t("Found online"), back: "#/songs" })}${emptyState(t("This search is over"), t("Search again to see the songs found online."))}`;
    return;
  }
  setTitle(song.title, t("Songs"));
  const actions = ctx.canEdit
    ? `<div class="bar-actions">
        <button type="button" class="icon-button" data-online-edit aria-label="${t("Edit before adding")}" title="${t("Edit before adding")}">${icon("edit")}</button>
      </div>
      <button type="button" class="button primary small" data-online-add>${icon("plus")}<span>${t("Add to library")}</span></button>`
    : "";
  const meta = [song.artist].filter(Boolean).map((part) => escapeHtml(String(part)));
  // Laid out like a song's page (beside the list on wide screens too).
  ctx.main.innerHTML = `<div class="swipe-view online-song">${pageHead({ title: song.title, subtitle: t("Found online"), back, actions })}
  <p class="online-source">${[...meta, t('Found on <a href="{url}" target="_blank" rel="noopener noreferrer">{source}</a>', { url: escapeHtml(song.source_url), source: escapeHtml(song.source_name) })].join(" · ")}</p>
  <p class="muted online-note">${t("Not in the library. Look it over, then add it if you want it.")}</p>
  ${renderSongBody(prepareSong(song.chordpro, 0), readReaderOptions())}</div>`;

  const addButton = ctx.main.querySelector<HTMLButtonElement>("[data-online-add]");
  addButton?.addEventListener("click", () => void ctx.run(async () => {
    addButton.disabled = true;
    try {
      const created = await ctx.api.createSong(song.chordpro);
      showToast(t("Added {title} to the library.", { title: song.title }));
      announce(t("Added {title} to the library.", { title: song.title }));
      ctx.navigate(`#/songs/${created.id}`, true);
    } catch (error) {
      addButton.disabled = false;
      if (error instanceof ApiError && error.status === 401) return ctx.signOut();
      showToast(errorMessage(error), true);
    }
  }));
  ctx.main.querySelector("[data-online-edit]")?.addEventListener("click", () => {
    draft = song;
    ctx.navigate("#/songs/new");
  });
}

/**
 * Online search under any song search: offered as a button once the query
 * is long enough, never started by itself (it takes seconds). Results are
 * links to each song's page.
 */
export interface OnlineSearch {
  /** The library search for `query` finished, with this many songs. */
  update(query: string, librarySongs: number): void;
  /** Look online now (Enter in the field when the library found nothing). */
  search(): void;
  /** Whether Enter should look online: offered, the library found nothing. */
  offersOnEnter(): boolean;
  destroy(): void;
}

/**
 * `box` is where the offer, the search and its results go, under the list.
 * `opened` runs before a song's page opens (a sheet closes itself).
 */
export function mountOnlineSearch(ctx: AppContext, box: HTMLElement, opened?: () => void): OnlineSearch {
  let query = "";
  let libraryEmpty = false;
  let songs: OnlineSong[] | null = null;
  let abort: AbortController | null = null;
  let failed = "";

  const render = () => {
    box.hidden = !ctx.canEdit || query.length < ONLINE_MIN_CHARS;
    if (box.hidden) {
      box.innerHTML = "";
      return;
    }
    const q = escapeHtml(query);
    if (abort) {
      box.innerHTML = `<div class="empty-state online-state" aria-busy="true">
        <span class="spinner" aria-hidden="true"></span>
        <h2>${t("Searching online for “{query}”…", { query: q })}</h2>
        <button type="button" class="button secondary" data-online="cancel">${t("Cancel")}</button>
      </div>`;
    } else if (songs?.length) {
      box.innerHTML = `<h2 class="list-heading">${t("Found online")}</h2><ul class="list flat-list">${onlineRows(songs)}</ul>`;
    } else if (songs) {
      box.innerHTML = emptyState(t("Nothing found online for “{query}”", { query }), t("Try the full title, or a line from the lyrics."));
    } else {
      box.innerHTML = `${failed ? `<p class="form-message pad">${escapeHtml(failed)}</p>` : ""}<div class="online-offer"><button type="button" class="button secondary" data-online="search">${icon("search")}<span>${t("Search online for “{query}”", { query: q })}</span></button></div>`;
    }
  };

  const stop = () => {
    abort?.abort();
    abort = null;
  };

  const search = async () => {
    if (!ctx.canEdit || abort || query.length < ONLINE_MIN_CHARS) return;
    const mine = new AbortController();
    abort = mine;
    songs = null;
    failed = "";
    render();
    announce(t("Searching online for {query}", { query }));
    try {
      const result = await ctx.api.searchOnline(query, mine.signal);
      if (abort !== mine) return;
      songs = result;
      keepFound(query, result);
      announce(result.length ? tn(result.length, "Found {n} online", "Found {n} online") : t("Nothing found online"));
    } catch (error) {
      if (abort !== mine) return;
      if (error instanceof ApiError && error.status === 401) return ctx.signOut();
      failed = errorMessage(error);
    } finally {
      if (abort === mine) {
        abort = null;
        render();
      }
    }
  };

  const click = (event: Event) => {
    const target = event.target as HTMLElement;
    const action = target.closest<HTMLElement>("[data-online]")?.dataset.online;
    if (action === "search") void search();
    if (action === "cancel") {
      stop();
      render();
    }
    if (target.closest("[data-online-song]")) opened?.();
  };
  box.addEventListener("click", click);

  return {
    update(next, librarySongs) {
      libraryEmpty = librarySongs === 0;
      if (next === query) return render();
      stop();
      query = next;
      failed = "";
      songs = foundBefore(query);
      render();
    },
    search: () => void search(),
    offersOnEnter: () => ctx.canEdit && libraryEmpty && !abort && !songs && query.length >= ONLINE_MIN_CHARS,
    destroy() {
      stop();
      box.removeEventListener("click", click);
    },
  };
}
