---
type: Concept
title: Web client
description: The bundled mobile-first Vite/TypeScript client — hash routes, tab bar and side rail, sticky bars, the current set and one-tap adding, song reader with chords and transpose, how to play a tapped chord on guitar or piano, set editor with drag to reorder, service view with swipe and Lead (moving shared-link pages along, with a watching count), remote screen with live push and room names, the token-free /join room reader, Settings with its own menu (account, sharing, desktops, API tokens…), the API reference, People screen for owners, role handling and refresh, installable app with offline copies, session and preference storage, the desktop consent screen, and what it does not expose.
tags: [web, ui, vite, typescript, mobile, pwa, offline]
status: stable
sources:
  - id: main
    resource: /web/src/main.ts
    title: Boot, auth screens, desktop consent, shell, hash router, scroll handling, theme, service worker registration
  - id: context
    resource: /web/src/context.ts
    title: AppContext (canEdit, currentSet, navigate, run) and the page header
  - id: current-set
    resource: /web/src/current-set.ts
    title: Choosing the current set, queued edits with retry, offline prefetch
  - id: install
    resource: /web/src/install.ts
    title: Install prompt and Home Screen detection
  - id: songs
    resource: /web/src/views/songs.ts
    title: Song list with paging and add buttons, reader, editor, add-to-set sheet
  - id: sets
    resource: /web/src/views/sets.ts
    title: Set list, detail, editor, service view
  - id: api-docs
    resource: /web/src/views/api-docs.ts
    title: API reference drawn from /api/openapi.json
  - id: remote
    resource: /web/src/views/remote.ts
    title: Remote list and desktop screen, room rename and link
  - id: room
    resource: /web/src/views/room.ts
    title: Join page and room reader (/join)
  - id: settings
    resource: /web/src/views/settings.ts
    title: Settings pages (account, appearance, app, library, sharing, desktops, API, about) and their menu
  - id: people
    resource: /web/src/views/people.ts
    title: People (owners)
  - id: chordpro
    resource: /shared/songs/chordpro.ts
    title: ChordPro parsing and transposition for display
  - id: render
    resource: /shared/songs/song-preview.ts
    title: Reader rendering, settings panel and key label
  - id: chord-viewer
    resource: /shared/songs/chord-viewer.ts
    title: How to play a tapped chord (sheet, drawings, instrument choice)
  - id: chord-shapes
    resource: /shared/songs/chord-shapes.ts
    title: Chord names, guitar shapes and piano voicings
  - id: chord-audio
    resource: /shared/songs/chord-audio.ts
    title: Playing a chord with Web Audio
  - id: ui
    resource: /web/src/ui.ts
    title: Toasts with Undo, visibility-aware polling, preferences
  - id: api
    resource: /web/src/api.ts
    title: SongServerApi wrapper, readEvents (server-sent events over fetch)
  - id: types
    resource: /web/src/types.ts
    title: Response types (mirrors models.rs by hand)
  - id: sw
    resource: /web/public/sw.js
    title: Service worker (app shell, bundles, song and set reads)
  - id: manifest
    resource: /web/public/manifest.webmanifest
    title: Web app manifest and icons
  - id: tokens
    resource: /shared/psa150-tokens.css
    title: Shared design tokens (both apps use them)
  - id: shared-icons
    resource: /shared/icons.ts
    title: Shared icon paths (both apps use them)
  - id: styles
    resource: /web/src/styles.css
    title: Layout and components
  - id: vite
    resource: /web/vite.config.ts
    title: Dev server on 5173 proxying /api to 8080
generated: { by: agent, at: 2026-11-03T14:00:00Z }
---

# Web client

A single-page app in plain TypeScript, built for phones first: no framework,
and each screen is rendered as an `innerHTML` template string. Every
user-supplied string goes through `escapeHtml`. It talks to the server only
through `SongServerApi` and the public `/api/v1` endpoints
([API contract](api-contract.md)). `types.ts` copies the Rust models **by
hand**, so a change to the API schema needs a matching change there.

## Boot and sign-in

Boot first checks the query string for a desktop sign-in request
([below](#desktop-sign-in)). Then `/join` and `/join/{room}` open the
[room reader](#following-a-room) whatever the session, without the shell and
before anything else. Otherwise it calls `GET /info`. If the server is not
initialised it shows **Set up your song server** (church, your name, username,
password of at least 10 characters). When the stored session is missing or
expired it shows the [visitor shell](#public-library-visitors) if
`public_library` is true (and no desktop is asking to connect), else
**Sign in**. With a valid session it shows the signed-in shell (or the desktop
consent screen) and then reads the session again with `GET /session`: a new
role, name or church is stored and the screen redrawn, and a token the server
no longer accepts signs out. The same check runs when the app comes back into
view or online, at most once a minute (`refreshSession`). If the server cannot
be reached it shows "The song server is not reachable" with **Try again**. A
sign-in refused for too many wrong passwords shows the server's message, such
as "too many failed sign-ins; try again in 15 minutes". When `/info.rooms` is
true, the sign-in page has **Follow the words in a room** and the visitor
shell a **Join a room** tab, both opening `/join`.

## Public library visitors

When an owner has made the library public, a signed-out visitor gets a shell
with two tabs: **Songs** and **Sign in**. Only the routes marked `visitors`
open (`#/songs` and `#/songs/{id}`, read through `/public/songs`; the default
route is `#/songs`). The reader shows no edit or add-to-set controls. Any
members' route, such as a link to a set, opens sign-in instead. Sign-in then
has **Back to the songs**, and signing in keeps the current route, so a shared
song link stays on that song. Signing out returns to the visitor shell. The
subtitle is `public_library_name` from `/info`.

## Shell and routes

Signed in, the app is a shell with four sections: **Songs**, **Sets**,
**Remote** and **Settings** (visitors: **Songs** and **Sign in**). At 900 px and
wider they are a narrow rail of icons as in the desktop app (the one in use
marked by a short line at its left edge, centred and half its height, as in
the desktop; names as tooltips; the version and build time are in
the brand's tooltip and for screen readers), and each screen sits in a pane
with a hairline edge on the dotted dark ground (`--pane-bg`, `--gutter` keeps
the reading width). At 1100 px and wider the songs are laid out as on the
desktop (`body.split`): the song list in a pane of its own (`aside#browse`,
mounted by `syncBrowsePane` in `main.ts` and kept while songs open beside it,
the open song marked) and the chosen song in a pane under a 72 px head with
its title and toolbar; each pane scrolls inside. `#/songs` there shows
"Choose a song". On phones there is no tab bar: the
same `nav#sections` is a drawer that slides in from the left when you tap ☰
(`menuButton()`: beside the search field on Songs, in the bar on Sets, Remote
and More; screens with Back have no ☰). A dimmed shade covers the page. The
drawer closes when you pick a section (including the current one), tap the
shade, press Escape, or swipe it left: it follows the finger, and closes past
35 % of its width or on a quick flick, otherwise it springs back. In the
installed app (`display-mode: standalone` or `navigator.standalone`) a swipe
in from the left 24 px pulls the drawer out under the finger, with the same
thresholds, on screens that show ☰ and when no sheet is open. In the browser
that edge is Safari's Back, so the edge swipe is off there. At the bottom sits the **dock**: the offline notice and one
card with the [current set](#current-set) and, while a church desktop
projects, the [projector switch](#following-the-projector). The song and set
editors hide the dock. A set's own page and its service view leave the set
out of the card and show only the projector switch (and an offline notice);
in the service view the dock sits on the step bar.
Routes live in the URL hash, so the server's static file serving (which has no
SPA fallback) is enough, and links can be shared or bookmarked. The real
paths are the song permalink `/songs/{id}`
([deployment](deployment.md#song-permalinks)), which the app turns into
`#/songs/{id}` with `history.replaceState`, and the room reader's `/join` and
`/join/{room}`, and the [account links](#invite-and-reset-links)
`/invite/{token}` and `/reset-password/{token}`, which stay as they are. The service worker answers any
navigation offline with the saved `/`, but saves only `/` itself.

| Route | Screen |
| --- | --- |
| `#/songs` | Song search and list (default route, signed in or not) |
| `#/songs/new`, `#/songs/{id}/edit` | ChordPro editor |
| `#/songs/{id}` | Song reader |
| `#/songs/{id}/chords` | Chords from the web (leaders) |
| `#/sets` | Set list |
| `#/sets/new`, `#/sets/{id}/edit` | Set editor (`#/sets/new?song=…&transpose=…` starts with one song) |
| `#/sets/{id}` | Set detail (leaders: Share on a link) |
| `#/sets/{id}/play/{index}` | Service view |
| `#/remote` | Desktops of the church |
| `#/remote/{deviceId}` | One desktop's remote |
| `#/settings`, `#/settings/{page}` | Settings: account, appearance, app, library, sharing, desktops, API, about (`#/settings` alone is the list of pages on phones, the first page wide; `#/more` goes here) |
| `#/people` | People of the church, a Settings page (owners; others get "Only owners manage people") |
| `#/api` | API reference (also `/api/docs`; visitors too when the library is public) |

Inside Settings (its pages, People and the API reference) the menu is Settings' own (`body.settings-nav`, `settingsNav` in `main.ts`): Back to the songs, then the pages this person has (`settingsPages`). Wide, the rail widens to 220 px with the pages' names.

An unknown route goes to `#/songs`. A 401 from any screen clears the session
and shows sign-in. A 404 shows "Not found".

**Page header** (`pageHead`): a sticky bar with Back, the screen's actions
and, once the large title has scrolled under it, the title; below it a large
title that scrolls with the page. The bar blends into the page until you
scroll. On the song reader and the service view it slides away while reading
down and comes back on any scroll up. Screens with no Back and no actions
(Remote, More) have only the large title. The church's name over the tab
screens (Songs, Sets, Remote, More) shows only at 900 px and wider. On phones
the Sets list is `compact` (the title sits in the bar beside New, with no
large title), and the Songs list has no header at all (`wideOnly`): it starts
with the search field and New beside it, stuck to the top while the list
scrolls.

**Scroll position**: Back and Forward return to where you were (the position
is saved in the history entry once scrolling settles); any other navigation
starts at the top.

**Titles and focus**: each screen sets the tab title ("Amazing Grace · Songs
· PSA150"). After navigating, focus moves to the screen's heading; a redraw
of the same screen keeps focus on the control in use. A Skip to content
link comes first. Keyboard, screen reader and contrast behaviour is on the
[accessibility](accessibility.md) page.

## Current set

The set this phone adds songs to (`current-set.ts`). A set chosen on the
phone (**Make this the current set** on a set's page, adding a song to a set
from the add-to-set sheet, or saving a set started with **New set…** from a
song; stored as the `current-set` preference) wins while it exists and its date is not past;
otherwise it is the next dated service, today included, with the most
recently edited winning a tie. Undated sets are current only when chosen.
Putting the current set away (the bar's ✕, or **Stop using as the current
set** on its page) stores `none`: there is then no current set, dated
services included, until a set is chosen again; the toast's **Undo** restores
the earlier choice. It is per phone: other people's phones and the desktops
are not affected.

- **Current set card** in the dock, frosted over the page and kept compact so
  the projector switch fits beside it: date, name over the song count;
  tapping it opens the set, and its ✕ puts the set away. It pulses when the
  count changes, and says "Song added" or "Song removed" in place of the
  count for a moment.
- **Song list**: leaders see a ＋ on every row. Tapping adds the song to the
  current set; a ✓ shows it is already there, and tapping ✓ removes its last
  entry. Both show a toast with **Undo**. Without a current set the tap opens
  the add-to-set sheet.
- **Song page**: in the bar at the top, + adds the song to the current set
  (with the reader's transpose) and turns into ✓ when it is in it (tap to
  remove, with Undo), and the sets icon opens **Add to a set** for any set
  (the only one when there is no current set).
- Edits run one at a time. Each reads the set fresh (`cache: "no-store"`),
  changes the items and saves with `base_version`; a 409 is retried once from
  the new version, so quick taps and other people's edits are not lost.
- The set reloads on sign-in, when the app comes back to the foreground, when
  the connection returns, and after saving or deleting a set.

## Songs

- **How it is played** (`song-media.ts`, `youtube.ts`): pills under a
  song's title. A **YouTube** pill when the song's `{meta: youtube}` is a
  YouTube link (any usual form, opened as `watch?v=` in a new tab; public
  visitors see it too). For anyone signed in, a pill per recording with its
  maker's initials, Play and its length; visitors reading a public library
  get the same pills and player, makers included, through
  `/public/songs/{id}/recordings`. Tapping a pill grows it into the
  player (the whole width on a phone, at most 560 px wider): the initials,
  Play / Pause, a scrubber (a range field: drag or arrow keys to seek, its
  value read as "0:18 of 4:08") with the time, and a cog. The cog opens a
  well like the editor's (`.ce-well`: on phones it comes up from the bottom
  of the screen, wider it drops from the player's right end; a tap elsewhere
  or Escape closes it): every recording with its maker, day
  and length (tap one to play it instead; the one playing is checked), for
  leaders and owners a **Delete** beside each, asking first, then **Record
  another**, **YouTube** and **Close the player**, which goes back to the
  pills. Recordings play from a
  play link (a visitor's from the public audio URL, which needs none), streamed, one at a time; a WebM recording without its length is
  sought to the end once so the player shows its length; a run-out link is
  renewed once; playing goes on when the song is transposed. Leaders and
  owners record from ⋮ (**Record how it is played**) while the song has no
  recording, then from the **+ 🎤** pill. The recorder is a sheet: **Start
  recording** opens the microphone and counts 3, 2, 1 (with **Cancel**),
  then records with a running clock until **Stop** (the screen is kept on);
  a waveform of the microphone's loudness scrolls by from the count on, red
  while recording. Once recording, the sheet collapses to a card in the dock
  above the current set (clock, waveform, **Stop**, ⌃ to open it again), so
  the song can be read meanwhile; closing the sheet while recording does the
  same. **Stop** brings the sheet back. Then listen to it and **Save** (no title to fill in; it
  is "Recording"), or **Record again**. It asks the microphone for music (no echo
  cancelling, noise removal or levelling), records WebM/Opus or, in Safari,
  MP4 at 128 kbit/s, and stops by itself after 30 minutes. Recordings are not
  kept offline.
- **Song editor details**: **YouTube** sits with Author, Number and the
  rest; a detail ChordPro has no directive of its own for is written as
  `{meta: key value}`.

- **List**: search as you type (250 ms pause) over title, number, author or a
  line; the search field stays right under the bar while scrolling (the list
  always has the bar, which shows "Songs" once scrolled). Songs come 100 at
  a time (`GET /songs?limit=100&offset=…&sort=…&direction=…`); the next page
  loads as the end of the list comes near, with a **Show more songs** button
  as a fallback. The song number sits in a column left of the title. When any
  listed song has a number, the column keeps its width for every row and a
  **No** / **Song** header above the list sorts by number or title, like the
  desktop's column headers: tapping the sorted column flips the direction (↑
  or ↓), tapping the other starts ascending. Songs without a number come last.
  The choice is kept in `localStorage["psa150-song-sort"]`
  (`{column: "title"|"number"|"key", direction}`). Each row shows the song's
  key on the right; a **Key** header sorts by it (C to B, major before minor).
- **Online search**: when a search of at least 3 characters finds nothing
  (no key filter, and the person can edit), the list says "No songs match
  "…"" and offers **Search online** (or Enter in the field); it never
  searches by itself. A spinner with **Cancel** while it runs, then **Found
  online** (title, artist · site); picking one opens its page to read
  (`#/songs/online/N`), where **Add to library** or **Edit before adding**
  puts it in the library. Set searches and the remote's Project a song offer
  it too. `GET /songs/online` ([online search](online-search.md)).
- **Key filter**: **Filter** at the right of the sort header opens a sheet
  (a bottom sheet on phones, a dialog on wide screens): All / Major / Minor
  and the twelve tonics, several at once, each with its song count from
  `GET /songs/keys`; keys no song is in are disabled. The list follows each
  tap (`key=…&key_mode=…`), alongside the search and any sort. While a filter
  is on, a chip under the header ("D, G · major ✕") shows it and clears it.
  Kept in `localStorage["psa150-song-key-filter"]` (`{roots, mode}`).
- **Editor header on wide screens** (1100 px and up, `DOCKED` in
  `words-editor.ts`): one bar across the page, ‹ **Back** with its word on
  the left, the Visual / Chords / ChordPro switch in the middle, and the
  section type, the details cog and **Save** on the right (the bar that
  floats at the bottom elsewhere moves into it; its panels drop down from
  it). The header has the rail's grey (`--rail-bg`), so it is not white on
  white in the light theme. The song is up to 880 px wide, and ChordPro with
  its preview beside it up to 1480 px. Narrower windows keep the bar in
  the header too. On phones (below 900 px) the header is Back, the switch
  as three icons, the cog and Save only: the key is in the cog's details,
  a section's name in the song (with a ▾) opens its panel, and the
  projector button is left out while a song is edited.
- **Song bar** (`shared/songs/song-actions.ts`, the same in the desktop app; the bar is one pill like the desktop's button groups): few icons. Fixed: Back, the current set's **+**/**✓**
  (leaders, when a set is current), for songs with chords a **chords
  on/off** switch (a chord diagram icon, `chordChart`; lit when on,
  remembered), **Share** and (leaders) **Edit**. On phones no used-often
  icon comes into the bar (`barActions`' `maxFrequent` 0), so the bar stays
  short; wider, up to two. Everything else is in **⋮** with icon and
  text: **Transpose** (icon "C → D", `transpose`; a row with − and + to tap and the key between them; the
  menu stays open while stepping), Add to a (another) set, Copy the words,
  and for leaders on a song with no chords **Chords from the web** (below),
  and for leaders last **Delete song** (red, `menuOnly`): it asks first
  ("Delete “…” for everyone?"), sends `DELETE /songs/{id}` with the
  revision the page shows as `base_revision_id` (a 409 says someone changed
  it), then goes to the song list with a toast. It is the API's soft delete;
  the web has no screen to restore it yet. Transpose is always in ⋮ ("− G +"), never in the bar, however much it is used: it is too wide for a phone's bar (`menuOnly`). The key
  is the song's `{key}`, else a guess from its chords (`guessKey`: the key
  whose scale fits most chords, the last chord being home counting most,
  major over its relative minor on a tie), moved with the transpose; with no
  chords at all it shows the steps ("+2"). In the song book a song opens in
  the key its reader chose last time (`transpositions.ts`): signed in, the
  person's own on the server (`/transpositions`, read with the favourites,
  each song's last step saved 0.6 s after it), a visitor's in
  `localStorage["psa150-transpositions"]`. A set item opens in the set's
  key and transposing there is not remembered. Under the title the key reads
  "A (orig. G, +2)", or "Transposed +2" without a key (`keyLabel`, given the
  song as written); lists show each song's own key. Transposing changes
  only what you see (and what you add to a set), not the song.
  A ⋮ action used often lately also comes into the bar as an icon, after a
  thin divider and with a small dot under it (title "… (often used)"), at
  most 2: it comes at 3 uses and goes when its uses fade (half every 14
  days) below 1.5. Uses are counted per screen in
  `localStorage["psa150-bar-usage-song"]`, from the menu and from the
  promoted icon (`bar-menu.ts`, tested). ⋮ and the fixed icons never
  shrink: when the bar is short of room (a narrow phone, a long title) the
  often-used icons are dropped from it (`.crowded`, measured whenever the
  screen is drawn or resized), so ⋮ is never pushed out. ⋮ lists every
  action, also those in the bar, which are tinted (`.in-bar`). The menu closes on Escape (focus
  back on ⋮), a tap outside or Tab, and moves with the arrow keys.
- **How to play a chord** (`chord-viewer.ts`): every chord in a song
  (`renderSongBody`, so the song page, service view, shared sets and the
  editor previews) is a button; tapping it opens a sheet with, on one line,
  the chord's name, kind and notes ("Major · G B D"), an instrument button
  ("Guitar ⌄") that opens a menu of instruments like ⋮ (the choice is
  remembered in `localStorage["psa150-instrument"]`; more instruments are
  added to `INSTRUMENTS`) and a round ▷ that plays the shape showing; then
  one box with the ways to play it side by side to swipe through (scroll
  snap; ‹ › and the arrow keys too), their name ("Barre, fret 1 · 1/6") and
  dots. It has no visible ×: a tap outside or a swipe down
  closes it (the × stays for screen readers).
- **Sheets** (`openSheet`/`closeSheet` in `views/songs.ts`, used by every
  sheet in the app): on phones a bottom sheet that slides up as it opens
  and down as it closes, whether by a tap outside, Escape, × or a swipe
  down (it follows the finger and closes when let go far or fast enough);
  on wide screens a centred dialog that rises a little and fades. No motion
  with reduced motion. Guitar shapes
  (`chord-shapes.ts`, tested) are found by searching the neck in standard
  tuning: the chord's bass lowest (a slash chord's bass too), every needed
  tone, at least four strings, four fingers with at most one barre, within
  four frets; ranked easiest first (open chords, then barre chords and
  shapes up the neck), with finger numbers and each string's name under it
  from the tuning (EADGBE, `GUITAR_TUNING`; dim when not played). Piano shows root position and
  the inversions near middle C, a slash bass in the left hand just below. ▷
  plays the shape from recordings of the real instruments (`chord-audio.ts`,
  `shared/sounds/`, served at `/sounds/` by `shared/vite-sounds.mjs`: Salamander Grand Piano every third semitone C2–C6,
  an acoustic guitar from tonejs-instruments every second semitone E2–D5,
  both CC BY 3.0 and credited under More → About and in
  `sounds/CREDITS.txt`; shortened, mono, 64 kbit/s MP3, about 1.25 MB in
  all). Each note plays the nearest recording a little faster or slower;
  the guitar strums low to high, a little uneven, the piano strikes
  together. An instrument's recordings load when the sheet opens with it
  (or it is chosen); until they are there (1.2 s at most) or if they fail,
  a synthesised plucked string or struck tone plays. Tapping a string that
  is played, or any key, in the drawing sounds that one note and lights it
  for a moment; a chord stops the one before, a single note rings on.
- **Chords from the web** (`#/songs/{id}/chords`, `views/find-chords.ts`):
  for a song without chords. It searches online (`GET /songs/online`) for
  the song's title at once; the field can be changed and searched again.
  Each version found is laid over **our** song by `shared/chord-match.ts`
  (shared with the desktop)
  (tested): each of our lines takes the chords of the online line most like
  it by its words (in any order; at least 0.6 alike; of equal ones the next
  after the last match), every chord going to the same word, as far into it,
  or, for a word the online line lacks, the same share of the way between
  the matching words around it. Lines with no such line get no chords, and
  lines that already have chords are left alone. The saved `{key}` always
  fits the saved chords. The key the online chords are in (`chordKey`) is
  their `{key}` when the chords agree with it, else the key they fit best
  (`guessKey`); with a `{capo}` only the chords count, as `{key}` then often
  names the key that sounds. Keys are compared by their chords
  (`keySteps`): a minor key and its relative major (Em and G) are the same.
  When the song's key and the chords' key differ, the summary says so and
  the leader picks **Keep <song key> (chords ±n)** (the default; the chords
  are moved) or **Change the song to <chords' key>** (its `{key}` is
  rewritten). A song without a key gets the chords' key; when the chords'
  key cannot be told they are kept as written, with a note to check them.
  Only chords (and that key) change: words, sections and every other line
  stay byte for byte. The versions are listed
  best first with "N of M lines" (a version matching none is disabled); the
  chosen one shows a summary (lines, source link, key moved) with **Save
  chords** and the preview, our song with its new chords. Save sends
  `PUT /songs/{id}` on the revision opened (409: someone changed it) and
  returns to the song. Nothing is saved before that. Words that differ a lot
  from every online version, such as a Norwegian translation of an English
  song, get no chords.
- **Reader**: the song with section labels and chords above the lyrics,
  parsed in the browser by `chordpro.ts` with the desktop's stanza rules
  (a blank line starts a new verse; unlabelled verses are numbered). Chords
  on or off and Transpose (view only, never saved) are bar actions, see
  **Song bar** (`readerBarActions` and `onReaderAction` in `song-render.ts`).
  There is no text size control (see [accessibility](accessibility.md)).
  Chords are remembered. The key (with any transpose, the same key the
  transposer shows) is under the title: "Key A +2". Shows the first 8 characters of the
  revision id, and sets the tab title to the song's. **Share** (in ⋮)
  copies the song's permalink, `<origin>/songs/{id}` (a real path, so the
  server can add link-preview tags; on load the app replaces it with
  `#/songs/{id}`). **Copy the words** copies the lyrics alone: no section
  labels, chords or comments, a blank line between sections (`songText`).
  Selecting part of a song and copying (Ctrl+C) gives the same lyrics-only
  text: labels, chords and comments are unselectable, and a `copy` handler
  (`installLyricsCopy`) strips them from the selection. Both copy buttons use
  the Clipboard API, then `execCommand("copy")` (plain-HTTP LAN addresses have
  no Clipboard API), then a prompt. When the library is private, the share
  toast says only people who can sign in can open the link.
- **Editor** (`chord-editor.ts` on the model in `chord-doc.ts`): **Visual**
  by default, with a **Visual / Chords / ChordPro** switch in the bar (the
  screen's own "Edit song" heading is for screen readers only). In Visual
  and Chords the song's title is the large editable heading at the top. A
  floating bar at the bottom, in all three modes (fixed by CSS; only a
  phone's keyboard lifts it), holds Save (a floppy-disk icon and "Save"); there is no Cancel, as Back
  leaves without saving. It also has a cog (in every mode) that opens
  a panel with key and capo (changing the key offers to move
  the chords too) and *More details* (author, number, CCLI, tempo, time,
  copyright; other `{meta}` fields as read-only text). **Visual**
  (`words-editor.ts`) is the whole song as one text, as it reads: each
  section a paragraph with its name above it (verses numbered by order, or
  the section's own name), no chords shown, but every chord stays on its
  letter as the words change. Enter on an empty line starts a new section,
  and Backspace at the start of a section joins it to the one before (Delete
  at the end of one joins the next). In Visual the bar also has a button
  with the type of the section the caret is in ("Verse"); it opens a panel
  (rounded, with a check by the type in use) to change the type, name the
  section, add a note, move, duplicate or delete it; tapping a section's
  name in the song opens the same panel. Enter is taken at the key (not
  left to the browser's line break, which webviews give differently), and
  the words have the Mac's inline predictions and autocorrect off. Notes and unknown lines are fixed grey rows
  (tapping a note changes it). Typing within a line is the browser's; any
  change across lines (Enter, joins, a selection over several lines, cut,
  paste) is made on the model (`replaceRange`, `splitSection`,
  `joinSection`) and drawn again. Chords on text deleted across lines are
  lost, with a toast and Undo. Copying puts the words on the clipboard, and
  pasting the same text here puts the chords back too; other pasted text
  with chords written over the words turns them into ChordPro, and
  headings such as "Chorus" start sections. **Chords** shows the same
  sections (names only) with the chords over the words and the words
  locked: they keep a caret for the keyboard but take no typing, and a
  phone shows no keyboard. With a mouse, the space above a line is split
  into unseen boxes, one per letter (as wide as the letter); the one under
  the pointer shows, reaching down over its letter, and clicking it opens
  the chord bubble there. On a touch screen, holding a place in the words
  for 300 ms (or sliding sideways from it) shows the same box at the letter
  under the finger, while a quick tap only closes the bubble; sliding
  sideways moves it along the
  line, and from then on up and down to other lines too, the page holding
  still and scrolling by itself near the screen's top or bottom (moving up
  or down first scrolls as usual), and letting go (or Enter, `[` or Ctrl+K
  at the caret) opens a bubble just under that letter with one row: the
  song's chords in the order they first come, then the rest of the key's,
  each once (`bubbleRow` in `chord-picker.ts`, tested). The chord suggested
  at the place has a dot: the one at the same place (same line, same chord
  in it) in the nearest earlier section of the same kind, else what
  usually follows the chord before. The row keeps its order while chords
  are tried in turn. Then "…" and, on an existing chord, a remove button.
  "…" shows a builder instead of the row, as OnSong's Chord Builder and
  Logic's chord editor do: ‹ back, the chord at the place large, remove;
  the twelve roots spelled for the key (its scale notes stronger), the
  kinds (Major, m, 7, maj7, m7, sus2, sus4, add9, 6, dim, aug) and behind
  "/" the bass notes; each tap puts the chord in and sounds it. With a
  keyboard (not on touch screens) a field reads a chord typed loosely
  (`readChord`: "fiss moll", "f#m", H for B, "c / e") and shows what it
  puts in; a dashed box shows where the chord goes, and tapping a
  chord puts it in and keeps the bubble open on it, so another tapped
  replaces it, until a tap elsewhere or Escape (a chord typed in the field
  closes it). While the field has focus the page scrolls so the line, the
  field and the chords under it are in view below the top bar, the song
  getting room below it (`revealBubble`, `.ce-typing`). Drag a chord (along its line or to
  another line; the page does not scroll from a chord) or use ←/→ to move it.
  On a touch screen the words are not editable and nothing in Chords can be
  selected (no long-press selection or callout), and while a finger places
  or drags a chord a magnifier above it shows a larger copy of the line,
  centred on the box or the chord and its letter (`showLoupe`): a capsule of
  glass like the phone's own text magnifier (soft shadow, light rim, a
  reflection along the top) with a point down to the finger.
  A chord sounds when it is put in (from the bubble, in Chords or
  ChordPro) and when a chord is tapped (or Enter on it), its easiest shape
  on the chord sheet's instrument (`soundChord` in `chord-viewer.ts`).
  **Chord sound** in the cog's panel turns this on or off
  (`localStorage["psa150-chord-sound"]` = `off`; on by default) and chooses
  Guitar or Piano, the same `psa150-instrument` as the chord sheet; each
  change plays the chord of the song's key. The same chord still ringing
  (2.5 s) is not started again (`playChord(…, unlessRinging)`).
  Unknown directives and `#` lines show as grey rows and are kept. The
  ChordPro side is the source with colours, a list of problems by line and
  a preview (on wide screens beside it, half each, the same height, each
  scrolling in itself and both together by the same share of their length).
  The bar's section button and cog work there too: the song is read from the
  source on every change, and a change made in a panel is written back
  (untouched lines exactly), with the cursor kept on its line. It is typed as it is, `[chord]`
  too; tapping or clicking opens no bubble, and only Ctrl+K opens the same
  bubble at the cursor, which puts `[chord]` there or, inside a `[chord]`,
  changes it. The source round-trips: lines that
  were not edited are written back exactly, so saving an untouched song
  sends the same bytes (the import dedup hash is over the bytes). New songs
  start from a title/author/key/verse template. Saving an existing song
  sends its `revision_id` as the base; a 409 keeps the editor's text and
  links to the latest version ([songs and revisions](songs-and-revisions.md)).
- **Add to a set** sheet: upcoming sets (soonest first) and undated ones,
  the current one marked; appends the song with the reader's transpose
  through `PUT /sets/{id}` with the set's version, or starts a new set with it.

## Sets

- **List**: "Upcoming" (today or later, soonest first), "No date" and
  "Earlier" (newest first), with a date badge, item count and a **Current**
  badge ([sets](sets.md)).
- **Detail**: **Make this the current set** (unless its date is past), or
  **Stop using as the current set** when it is (the current set bar is hidden here), then the items in order (no
  position column) with song number, transpose and note. Tapping an item starts the service view there.
  A deleted song shows as "Deleted song". Leaders have Share and Edit in the
  bar; Share looks switched on while the set is shared and opens the share
  sheet ([shared sets](shared-sets.md)).
- **Editor**: the title in the bar beside Back on phones (`compact`, at
  the bar's 17 px rather than the 22 px of top-level compact screens); name
  and service date (defaults to the next Sunday) side by side, items by
  title only (no position number or song number) that can be dragged by
  their grip (with a mouse; touch screens have no grip) or moved with the
  arrow buttons and removed, a blank-screen item, and a song picker sheet
  that stays open while adding and marks songs already in the set. There is
  no note or transpose control: an item's note and transpose (set on the
  desktop, or a transpose from "Add to a set" in the reader) are kept, and a
  transpose shows under the title. Back is Cancel; Delete and **Save** sit in
  the bar. Item ids are made in the browser (`crypto.randomUUID()`) and kept
  across edits. Save sends the set's `version` as `base_version`; a 409 keeps
  the form and links to the other version. Delete asks for confirmation and
  sends `base_version`.
- **Service view**: one item at a time, with the key under the title, in
  the item's own transpose, with chords on or off as last set on a song
  page (no **Chords and key** panel here). Move with the bottom step bar (Previous and Next, each with the
  title it leads to; at either end of the set that button is left out, and a
  set of one item has no bar), a horizontal swipe, or
  the arrow keys. It asks for a screen wake lock where the browser supports
  it. The Live button is in its bar like on every screen (see
  [Live](#live-follow-lead-control)). Moving through the set tells `live.ts`
  (`showItem`), so while leading the shared-link pages move with it, and while
  controlling the projector projects the item. The page
  also polls `GET /remote/desktops` every 15 s and redraws only when the
  **Project this on <desktop>** button changes ([remote control](remote-control.md)).
  That button is an icon in the bar beside Live (leaders, when a desktop
  accepts commands and none is under control; its label and tooltip name the room), so nothing but the
  key and the item's note sits between the title and the song.

The service view's polling stops while the page is hidden, such as a locked
phone or a background tab, and runs at once when it is shown again.

## Remote

Both Remote screens load `GET /remote/desktops` and then follow the server's
push (`GET /remote/desktops/events`, read with `fetch` by `readEvents` and
reconnected with a growing pause), so they change as soon as a desktop does,
instead of polling. Leaving the screen closes the stream; a 401 signs out
([remote control](remote-control.md#live-push)).

- **List** (`#/remote`): the church's desktops by **room name**, with the
  computer's name and what each shows underneath and an online dot. A line
  says anyone can follow a desktop's words at `<host>/join`.
- **Desktop** (`#/remote/{deviceId}`): the room name as the title and the
  computer's name and online state under it. It shows what is on screen, the
  current slide label and that slide's words, a pad with Previous, Blank and
  Next, the slide labels as buttons, and **Project** from a set item or a song
  search. Opening a desktop remembers it as the one the service view steers.
  Notices explain when the desktop is offline or has remote control off.
  Under **Room**: when the desktop shares its room, the join address with
  **Copy the link** and **Share** (where the browser can share); otherwise a
  note that its operator can turn sharing on in Psalm150's Settings. Leaders
  get a rename button in the bar: a sheet with the room name and **Pick
  another flower** (`PUT /device-tokens/{id}/room`; a taken name shows the
  server's message) ([rooms](rooms.md)).

## Movement on phones

`transitions.ts` makes the app move like a native one below 900 px, unless
reduced motion is asked for:

- **Screens slide** inside a view transition (`swapScreen`, where the browser
  has `document.startViewTransition`; elsewhere screens just change). `route`
  draws the new screen into a fresh `<main id="page">` off the page and swaps
  it in when ready (the old screen stays, dimmed after 150 ms, until then), so
  both can be animated as snapshots. `slideBetween` picks the way: deeper in
  the same section slides in from the right over the old (`push`), shallower
  slides out to the right (`pop`), a set's items slide sideways by their order
  (`next`, `prev`), another section does not slide. The bars (`.app-bar`,
  `.play-nav`, the dock, the shared page's banner) have their own
  `view-transition-name`, so they cross-fade in place while the content moves.
- **Swiping through a set** (service view and shared page, `bindItemSwipe`):
  the item follows the finger (`.play` `--drag`; the bars stay), past the ends
  it gives only a quarter; a swipe over 22 % of the width or a flick goes to
  the neighbour, whose slide starts where the finger let go; otherwise it
  springs back. Vertical scrolling stays the browser's (`touch-action: pan-y`).
  The left 24 px are left for Back.
- **Back**: in Safari, its own edge swipe animates; a `popstate` with
  `hasUAVisualTransition`, or within 1.5 s of a touch at the screen's edge, is
  not slid again (`takeBrowserAnimated`). The installed app has no browser
  gesture, so `bindSwipeBack` adds one on screens with Back: the screen follows
  the finger from the left edge (`#page` `left`, so the fixed bars stay put);
  past a third of the width, or on a flick, Back is pressed and the slide
  carries on from there.
- **Speed**: a song or set link starts loading on `pointerdown`; single song
  and set reads are remembered for 30 s and forgotten on any change made from
  the app (`SongServerApi.remembered`); the service view and shared page read
  the neighbouring items' songs ahead; taps have no highlight flash or zoom
  delay (`touch-action: manipulation`).

## Shared set page

`/shared/{key}` (`views/shared-set.ts`) is for anyone with a set's share
link, signed in or not, and stands outside the shell like the room reader:
the set, **Go through the songs**, and one item at a time at
`#/item/{itemId}` with words and chords. Its bar has the chords switch and
⋮ with Transpose ("− G +").
There is no Follow or
Project. The tab title has the set's day. Moving between the set and its
items slides like the app ([movement](#movement-on-phones)). When a leader leads the set, the page moves to the item they show
and says "Following <name>" above it. An editable link adds remove buttons
(with Undo) and **Add songs**.
Details in [shared sets](shared-sets.md).

## Following a room

`/join` and `/join/{room}` (`views/room.ts`) are for anyone, signed in or not,
and stand outside the shell: type the room name a desktop shows (the last one
joined is filled in), then read the projected words live in large text. The
whole song is shown with the current slide highlighted and followed; the bar
has smaller and larger text, high contrast (yellow on black), **Follow the
screen**, announcing each new slide to a screen reader, and **Leave**. The
screen is kept awake while words show. It uses `GET /public/rooms/{room}` and
an `EventSource` on its `/events`. The details are in [rooms](rooms.md).

## Settings

Settings (`views/settings.ts`, `#/settings/{page}`; it was called More, and
`#/more` still arrives here) is split into pages, listed in its own menu
(see Shell and routes) and, on phones, at `#/settings`:

- **Account**: name, role and church; **Change your password** (current and
  new password, through `PUT /account/password`; your other sessions end) and
  **Sign out**.
- **Appearance**: Automatic, Light or Dark, and the **Language** (see
  [Languages](#languages)).
- **App** (only where it applies): **Install PSA150** where the browser offers
  installation, or how to add it to the Home Screen in Safari on iPhone and iPad.
- **Library**: **Import ChordPro files** (`.pro`, `.cho`, `.chordpro`, leaders
  only) and **Export the library** (ZIP) ([import and export](import-export.md)).
- **People** (owners): the [People](#people) screen.
- **Sharing** (owners): **Who can read the songs** (**Signed-in members** or
  **Everyone**, through `PUT /church`, confirmed before opening it) and
  **Rooms** (**Shared** or **Off**, `public_rooms`; [rooms](rooms.md)).
- **Desktops** (leaders): the active desktop tokens by room name, with the
  computer's name, last use and **Revoke**, and **Create a token by hand**,
  shown once with a copy button ([auth and roles](auth-and-roles.md)).
- **API** (everyone signed in): your tokens, or the whole church's for an
  owner, each with its access and last use and **Revoke**, and **Create an
  API token**: a name and an access level from your own role down, shown once
  ([auth and roles](auth-and-roles.md#api-tokens)). Offline, it says the
  tokens show when you are online.
- **About**: the API reference, the OpenAPI document, the server version and
  the credits for the chord sounds.

## Languages

Every text on screen goes through `t()` / `tn()` from `shared/songs/i18n.ts`,
with the English text as the key (`t("Add {title} to {set}", { title, set })`;
`tn(count, "{n} song", "{n} songs")` for counted phrases, by the language's
plural rules). The web client speaks English, Norsk bokmål, Norsk nynorsk,
Svenska, Dansk, Suomi, Íslenska, Deutsch, Nederlands, Français, Español,
Italiano, Português and Polski (`LANGUAGES` in `web/src/i18n.ts`). The
language is the one chosen under Settings, Appearance
(`localStorage["psa150-language"]`; a change reloads the app), else the first
of the device's languages there is a catalog for (Norwegian without a written
form is Bokmål), else English. `loadLanguage` loads that catalog
(`web/src/i18n/{code}.json`, one chunk each) before the first screen; a text
missing from a catalog shows in English. Dates and numbers follow the same
language (`locale()`). Song words, section labels written in a song, chord
names and chord quality names ("minor seventh") are not translated, nor is
text from the server (error messages, the API's descriptions).

`node web/scripts/i18n-keys.mjs [code]` lists every key (or the ones a
catalog lacks), read from literal `t("…")` / `tn(n, "…", "…")` calls, so a
text must be written out in the call, never passed in a variable.
`web/tests/i18n.test.ts` fails when a catalog lacks a key, keeps one that is
gone, or changes the `{names}` in a text: a new text needs its translations in
the same change. The desktop uses `i18n.ts` with the other shared modules
and stays English until it loads catalogs of its own.

## API reference

`#/api` is the server's API reference, linked from **More → About** (with the
OpenAPI document and the server's version) and from the API tokens text, and
reachable at `/api/docs` (the server answers it with the app, which moves to
the hash route). It reads `/api/openapi.json`, so it always matches the server
it comes from, and the service worker keeps a copy for offline reading.

The top says what the API is (the document's description), the base address
(`<origin>/api/v1`), how to sign requests (with a link to make an API token)
and links the raw OpenAPI document for tools such as Postman. Operations are
grouped by the document's tags (the sections of `GROUPS` in `api.rs`), each a
`<details>` that opens to its description, whether it needs a token, its
parameters, request body and answers. Fields show their type in plain words
("text (uuid) or null"), whether they are required and their description;
data types that hold other types open in place ("Fields of RoomSlide"), so
reading never leaves the page. Every operation has a curl example built from
its schema, with a Copy button. A search box filters by path, method and
words and announces how many operations match.

## People

`#/people` lists the church's people (`GET /members`) with initials, name,
username, role and "cannot sign in" for disabled people; **Invite with a
link** (optional name and a role; the person chooses their own username and
password); and **Add a person** (name, username, first password, role;
viewer by default). Links not used yet (`GET /members/links`) are listed
under the people with when they stop working and **Withdraw**. A new link
shows once in a sheet with Copy and Share. Tapping a person opens a sheet:
name, username and role with **Save** (only changed fields are sent);
**Make a new password link**, or **Set the password** yourself (they are
signed out everywhere, API tokens keep working); **Disable sign-in** or **Let them sign in again**, with a
confirmation; and **Remove from <church>**, with a confirmation. Your own sheet
has no password or disable controls (use the lock under More) and says
**Leave <church>**, which signs you out; changing your own role takes you back
to More with the new role. The server's refusals, such as the last owner or a
person who also belongs to another church, show in the sheet
([auth and roles](auth-and-roles.md#members)).

## Live: follow, lead, control

`live.ts` puts what this phone does with the projector and the people around
it in one place: a **Live** icon button in every screen's top bar (put into
the bar's actions, or the song list's search bar before New, and put back
whenever a screen redraws its bar; a `MutationObserver` watches). Its icon
says the mode: a screen when nothing is on (with a red dot while the
projector shows words), an eye while following (accent), the broadcast sign
in red while leading (with how many follow), a screen with ▶ while
controlling (accent), and the broadcast sign with an accent dot for both. Its
label says it in words. It shows while a desktop is online, a mode is Tapping it opens the Live sheet:

- **Watch: Follow the projector** (everyone signed in), with the desktops as
  chips when there are several. It stands alone: turning it on stops leading
  and controlling, and a toast says so.
- **Lead** (owners and leaders): **Lead <set>** for the set open in the
  service view, else the current set; everyone with the set's shared link
  moves to the item this phone shows. It reports every 5 s
  (`PUT /sets/{id}/live`) from any screen while the app is open, and lets go
  a minute after the phone goes quiet ([shared sets](shared-sets.md#leading-live)).
  **Control the projector**: the chosen desktop (online, accepting commands)
  projects the item this phone opens in a set's service view
  (`project_set_item`, once per item), with a link to the remote. Leading and
  controlling go together or apart; either turns following off.
- **Turn everything off** while anything is on.

Leading and controlling last while the app is open; signing out ends all.

## Following the projector

`follow.ts`: signed in, the shell reads the church's desktops from the live
stream Remote uses (`GET /remote/desktops/events`), while the app is in
view. Turned on from the Live sheet (above), the projected song fills the
screen above the dock under a bar with the desktop's room name (a red dot
while it shows words; the status is for screen readers only), and a pill
with the eye and ✕. Two ways to see it, switched by the eye and remembered
(`follow-mode` preference):

- **The song** (default; `follow-song.ts`): the song as on its own page
  (`songPage` with no Back), read from the library by the `song_id` the
  desktop reports: chords, key, its bar with the title and the song's
  actions. The lines on the projector have a gold bar beside them and
  scroll to the middle as the slide changes (`projected-lines.ts` finds the
  slide's words among the song's lines, walking the slides in order so a
  repeated chorus finds its place). Owners and leaders edit it in the view:
  Edit (or a draft's Continue editing) opens the song editor there, key
  included; Save or Back comes back to the song on the screen, read afresh.
  While the editor is open the view holds still whatever the projector does,
  and leaving it any way keeps a draft. A projection with no song in the
  library (no `song_id`, or it cannot be read) shows the words instead.
- **Words only, as in the room** (the eye pressed): the words as the
  [room reader](#following-a-room) shows them: the song's title, every slide
  with the one on screen marked and scrolled to the middle, at the room's
  text size (`room-size`, set in `/join`).

The view lies over the page, which is inert meanwhile and stays where it
was, so switching off (the Live sheet, ✕ or Escape) shows the set or song as
you left it. Links in the view to the song shown or its editor open in the
view; any other link leaves it.
Following stays on between songs; it ends when every desktop goes away, on
going somewhere with a link or tab, and on sign-out. The desktop followed is
the one followed last if it projects (`follow-desktop` preference), else the
one chosen under Remote, else the first that projects. The words come from
the church's own stream, so this works whether or not the desktop shares its
room. Made for a leader stepping through a set in the service view who wants
to see what the projector shows, then go back to the set.

## Invite and reset links

`/invite/{token}` and `/reset-password/{token}` (`views/account-link.ts`) are
outside the shell, like `/join`. They read the link
(`GET /public/account-links/{token}`); a used, expired or withdrawn link says
so and asks for a new one. An invite shows the church and the role and asks
for name (filled in when the owner gave one), username and password; a reset
names the person and their username and asks for a new password. Using the
link (`POST`) signs them in: whoever was signed in on the phone before is
signed out, and the app opens on Songs
([auth and roles](auth-and-roles.md#invite-and-reset-links)).

## Roles in the UI

`canEdit` is true for owner and leader sessions. Viewers see no new-song,
edit, add-to-set (＋ or button), new-set, import, desktop-token, steering,
room-rename or project buttons; editor routes send them back to the read-only screen. They
can read songs and sets, see the current set bar and choose the current set,
use the service view, watch the remote screen and export,
and make read-only API tokens. Owners alone see **Church** (People, and
**Who can read the songs**), **Rooms** and everyone's API tokens.

## Installable app and offline use

- `web/public/` holds `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`
  (180 px), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and
  `manifest.webmanifest` (standalone, start at `#/songs`, dark theme colour).
  The icons are the Wind mark, gold on the dark tile (`shared/brand/`); the header shows it in `.brand-mark` (`shared/brand.ts`).
- `sw.js` (registered in production builds only):
  - the page: network first, the saved copy offline;
  - `/assets/` (hashed): from the cache once saved; the current bundle is
    saved at install, the newest 40 files are kept;
  - `/sounds/` (the chord recordings): from their own cache
    (`psa150-sounds-v1`) once saved, never trimmed;
  - `GET /setup`, `/sets`, `/sets/{id}`, `/songs` and `/songs/{id}`: network
    first; offline, after 4 s without an answer, or on a 5xx from the proxy,
    the saved copy. Reads with `cache: "no-store"` always go to the server;
  - writes and everything else go straight to the server.
- The current set's songs are fetched once per change of the set so the
  service view works offline. An **Offline** notice shows in the dock; writes
  fail with "You are offline. Try again when you are connected."
- Every way a session ends (sign-out, an expired session found at boot,
  **Use another account**, a 401 at desktop consent) goes through
  `clearSession`, which deletes the `psa150-api` caches and forgets the
  current set. It also posts `clear-api-cache` to the worker, which then
  saves no read that started before it.
- `#/sets/new?song=` takes only a song id; anything else is ignored.

## Desktop sign-in

The desktop opens the root URL with
`?desktop_redirect=<loopback URL>&state=…&code_challenge=…&device_name=…`.
`readDesktopRequest` accepts the redirect only when it parses as an `http:`
URL whose hostname is exactly `127.0.0.1`, `localhost` or `[::1]` with an
explicit port, and the challenge is 43–128 base64url characters. Otherwise the
page shows "This desktop sign-in link is not valid" and never redirects.

- Signed out: the sign-in screen, with the lede "Sign in to connect
  <device> to this song server."
- Signed in (or right after sign-in or setup): **Connect this desktop?**,
  naming the device and `session.church_name`, saying it can read and change
  songs and sets, with **Connect**, **Cancel** and "Use another account".
- **Connect** calls `POST /desktop-auth/codes` and then
  `location.replace(<redirect>?code=…&state=…)`, built with `URL.searchParams`
  so any existing query on the redirect is kept. A viewer session, or a 403,
  shows "Only leaders can connect a desktop. Ask a leader to sign in." and
  leaves only Cancel. A 401 returns to sign-in.
- **Cancel** goes to `<redirect>?error=access_denied&state=…`.

The session is shared by the browser's tabs, so a person already signed in
on that browser goes straight to the consent screen. The whole flow is in
[auth and roles](auth-and-roles.md#desktop-browser-sign-in).

## State and storage

- The session is kept in `localStorage["psa150-server-session"]`, so an
  installed app stays signed in until the session expires (7 days by default)
  or you sign out. A session left in `sessionStorage` by an older version moves
  over on first read.
- Per-device preferences are in `localStorage` under `psa150-*`: `theme`, `language`,
  `chords`, `desktop`, `current-set` and `follow-desktop` (the desktop followed last from the dock), and for the
  room reader `room` (the last room), `room-size`, `room-contrast`,
  `room-follow` and `room-announce`. Blocked storage is ignored.
- One `busy` flag stops overlapping actions; adding and removing songs from
  the current set is exempt so quick taps all count. Feedback is a toast that
  lasts 3.2 s, or 6 s when it has **Undo**.
- Sign-out (and "Use another account" on the desktop consent screen) sends
  `DELETE /session`, so the token stops working on the server, then clears
  the session and the cached songs and sets. The request is best effort:
  offline, the token stays valid until it expires.
- The role shown and the buttons offered come from the stored session,
  read again from `GET /session` at boot and when the app comes back into
  view (at most once a minute), so a role an owner changed shows without
  signing in again. The server enforces a new role at once.

## Shared song modules

Everything done with one song lives in `shared/songs/` and is the same code
in the desktop app, which imports the folder (and the sounds in
`shared/sounds/`) as it is: the editor (`chord-editor.ts`, `words-editor.ts`,
`chord-doc.ts`, `chord-picker.ts`), the song as it reads (`song-preview.ts`,
`chordpro.ts`; reader classes `.reader*`), how to play a chord
(`chord-viewer.ts`, `chord-shapes.ts`, `chord-audio.ts`), recordings and the
YouTube pill (`song-media.ts`, `youtube.ts`), sheets (`sheet.ts`) and their
CSS (`song-controls.css` before `styles.css`, `songs.css` after). The web
client gives them toasts and the screen wake lock through `setSongHost`
(`host.ts`) and its session's recordings through a `Recordings` object
(`songRecordings` in `views/songs.ts`). `web/src/song-render.ts` keeps only
the reader's bar actions and re-exports the rest. See
`/shared/songs/README.md`.

## Design tokens and themes

`shared/psa150-tokens.css` (design tokens) and `shared/icons.ts` (icon paths)
are used by both apps as they are. `web/src/icons.ts` wraps the paths in
an SVG string; the desktop wraps them in Lit. `<html data-theme="light|dark">`
picks a theme; without the attribute the system setting decides. "Automatic"
removes the attribute. The `theme-color` meta follows the chosen theme.

## Not exposed

Revision history (`/songs/{id}/revisions` and single revisions), deleted
songs and restoring them, deleted and restored sets, paging past the first 100
sets, the `from` filter on sets, renaming the church, and choosing a church at
sign-in.

## Develop and test

`cd web && bun install && bun run dev` serves on port 5173 and proxies `/api`
to `localhost:8080` (the service worker is not registered in dev). `bun run
build` runs `tsc --noEmit` and then outputs `vite build` to `web/dist`, which
the API serves in production ([deployment](deployment.md)). `bun run test`
runs the vitest tests in `web/tests/` ([build and CI](build-and-ci.md)).
