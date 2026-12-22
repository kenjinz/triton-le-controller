# Dark Theme and Reopening the Layers Workspace – Design (short)

_Date: 2026-12-22 · Status: dark theme agreed in conversation; reopen details are Claude's calls, awaiting the owner's OK_

## 1. Reopen the Layers workspace

**Why:** the owner shapes their own versions of several combinations over several days. Edits already persist
(`config/layer-edits.json`, verified: they survive closing the browser and stopping `start.bat`), but the Layers tab
starts empty, so each day they have to find and reopen every combination they were working on. The main idea:
**open the app tomorrow and see the same combinations open in the Layers tab, with my edits.**

**Goals**
- The Layers tab remembers which combinations are open, in their order, and whether each card is expanded or
  collapsed. On the next start the same cards come back.
- Adding a card, closing it (×), expanding/collapsing (also "Collapse all") updates what is remembered.

**Non-goals / anti-goals**
- Nothing is written to the Korg, and reopening must not change what the Korg plays: on start the app does **not**
  select any combination. Expanded cards are read from the Korg (the existing read-only single-combination read) when
  the Layers tab is shown; collapsed cards are read when expanded, as today. To edit, the owner clicks **Select** on a
  card, as today. *(Claude's call: starting the app should not change the sound under the owner's hands.)*
- No named versions or extra files to load (the owner does not need them).

**Design**
- New data field `layersOpen: [{ id: "A000", expanded: true }, …]` (valid combination ids, no duplicates),
  normalised in `web/js/store.js` like the other fields.
- Saved on the PC in a new optional file `config/workspace.json` (`tools/config_store.py` `FILES` + `OPTIONAL`
  defaults), shared with the theme choice below, so older config folders still load. Left out of "Export names" (it is this PC's workspace, like
  `listen`). *(Claude's call.)*
- `web/js/ui/layer-workspace.js` restores the cards on mount and reports changes through the existing `setData` path.

## 2. Dark theme

**Why:** the owner wants a dark look for the app.

**Goals**
- A dark "black Korg panel" theme: dark charcoal page, header, buttons, cards and lanes; the teal LCD and red
  Stop/LED accents keep their character.
- **The piano looks exactly as now** (cream keys, black keys with bevel, red strip) in the Layers tab and in the
  🎹 Play dock; it only gets a dark frame so it sits naturally on the dark page (owner's request: a recoloured piano
  would look strange).
- A ☾/☀ button in the header switches theme; the choice is remembered. Before any choice the app follows the Windows
  light/dark setting.
- Text keeps readable contrast in both themes.

**Design**
- Theme colours become CSS variables in `web/css/app.css`; `:root[data-theme="dark"]` overrides them. Piano rules keep
  their own fixed colours and are not touched by the theme.
- The choice is stored as `theme: "light" | "dark" | null` (null = follow Windows) in `config/workspace.json`,
  normalised in `store.js`, also kept in the browser copy so it is applied before first paint (no light flash).
  *(Claude's call: a new optional file, because the existing config files must keep their exact fields.)*

## Approaches

- **Reopen:** remember the open cards in the app's PC config (chosen: automatic, nothing to load) vs. a
  "save workspace to file / load from file" button (ruled out: the owner wants it to just come back).
- **Theme:** CSS variables with a dark override, piano excluded (chosen) vs. a CSS `filter: invert` trick (ruled
  out: it would recolour the piano and the LCD).

## Left to the builder

Exact dark colours, toggle icon placement, test layout (follow `npm test` + `tests/browser`, headless Chrome UI
tests for both themes).
