# Dark Theme and Reopening the Layers Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Layers tab reopens the combinations that were open last time (order + expanded state), and the app gets a dark theme with an unchanged piano and a ☾/☀ toggle.

**Architecture:** Two new data fields (`layersOpen`, `theme`) go through the existing data path (`store.js` normalise → `config.js` → `/api/config` → `config_store.py`), saved in a new optional file `config/workspace.json`. The Layers workspace restores its cards from `layersOpen` and reports every change through a callback. The theme is a `data-theme` attribute on `<html>`, CSS variables with a dark override, and the piano rules keep their fixed colours.

**Tech Stack:** Plain ES modules in the browser, `node --test`, Python `unittest` for the config server, headless Chrome self-test pages (`tests/browser/*-selftest.html`, run by `tests/ui.test.js`).

**Spec:** `docs/superpowers/specs/2026-12-22-dark-theme-and-reopen-layers-design.md`

## Global Constraints

- Nothing new may be sent to the Korg. Starting the app with restored cards must not select a combination: the only Korg traffic restored cards cause is the existing read-only single-combination read (`1D`), and only for expanded cards while the Layers tab is shown.
- `SCHEMA_VERSION` stays `3` (`config_store.validate` checks `version == 3`).
- Existing config files keep their exact fields; a config folder without `workspace.json` must load with `layersOpen: []`, `theme: null`.
- `exportData` ("Export names") leaves out `layersOpen` and `theme` (this PC's layout, like `listen`).
- The piano looks the same in both themes: `.piano*`, `.pkey*`, `.key-letter`, `.player-piano .pkey*` rules keep their own fixed colours (they may get a dark *frame* only via a surrounding element).
- `theme` values: `"light" | "dark" | null` (null = follow the Windows setting via `prefers-color-scheme`).
- All tests run with one `npm test`. Work on branch `feature/dark-theme-reopen-layers`.

## Review Focus

- A `layersOpen` entry for a combination id that is not valid (`"Z9"`, `"D000"`) or a duplicate → dropped on load, the rest still restore (Task 1 test).
- App starts on the Layers tab (`view: "layers"`) with three restored cards, one collapsed → only the two expanded ones are read, no Program Change sent (Task 2 test).
- Closing the currently *selected* card, then reloading → it stays closed (Task 2 test).
- Theme `null` and Windows switches light↔dark while the app is open → the page follows; after the owner picks a theme it no longer follows (Task 3 test).
- Dark theme: text in header, tabs, cells, lanes and the editor is readable (contrast ≥ 4.5:1) and the piano keys' computed colours equal the light theme's (Task 4 test).

---

### Task 1: Data fields and `config/workspace.json`

**Files:**
- Modify: `web/js/store.js` (`defaultData`, `normalize`, `exportData`)
- Modify: `tools/config_store.py` (`FILES`, `OPTIONAL`, `validate`)
- Modify: `README.md` (config file table)
- Test: `tests/store.test.js`, `tests/config_server_test.py`

**Interfaces:**
- Produces: `data.layersOpen: Array<{ id: string, expanded: boolean }>` (default `[]`); `data.theme: 'light' | 'dark' | null` (default `null`); `setLayersOpen(data, list) -> data` and `setTheme(data, theme) -> data` exported from `store.js` (both run the value through the same normalisers).

- [ ] **Step 1: Write the failing tests**

In `tests/store.test.js`:
- update `defaults` so `defaultData()` also has `layersOpen: [], theme: null`;
- `test('layersOpen keeps valid ids once, in order')`: normalising `{ layersOpen: [{id:'A005',expanded:false}, {id:'Z9'}, 'A001', {id:'A005'}, {id:'D000'}, {id:'B010'}] }` gives `[{id:'A005',expanded:false},{id:'B010',expanded:true}]` (missing/non-boolean `expanded` → `true`; strings, invalid ids and duplicates dropped);
- `test('theme accepts light, dark, otherwise null')`: `'dark'`→`'dark'`, `'light'`→`'light'`, `'blue'`/`1`/missing → `null`;
- `test('export leaves out layersOpen and theme')`: `JSON.parse(exportData({...defaultData(), layersOpen:[{id:'A000',expanded:true}], theme:'dark'}))` has neither key;
- `setLayersOpen`/`setTheme` return a new object, input untouched.

In `tests/config_server_test.py`: add `layersOpen=[], theme=None` to `self.data`; add `test_folder_from_before_workspace_json_still_loads` mirroring `test_folder_from_before_audio_json_still_loads` (unlink `workspace.json`, load → `layersOpen == []`, `theme is None`; save a change → file holds exactly `{'layersOpen': [...], 'theme': 'dark'}`); add a check that `layersOpen` that is not a list is rejected with 400 (match how invalid data is answered today).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/store.test.js` and `python tests/config_server_test.py`
Expected: FAIL (missing fields / unexpected configuration fields).

- [ ] **Step 3: Implement**

`store.js`: normalisers `normalizeLayersOpen(raw)` and `normalizeTheme(raw)` used by `normalize`, the two setters, and drop both keys in `exportData` next to `listen`. `config_store.py`: `FILES['workspace.json'] = ('layersOpen', 'theme')`, `OPTIONAL['workspace.json'] = {'layersOpen': [], 'theme': None}`, `validate` also requires `layersOpen` to be a list and `theme` in `(None, 'light', 'dark')`. README table row: `workspace.json` | Combinations open in the Layers tab and the light/dark choice (made on first change).

- [ ] **Step 4: Run to verify they pass**

Run: `npm test`
Expected: all pass (the existing `test_roundtrip` asserts the folder holds exactly `FILES`, so it now includes `workspace.json`).

- [ ] **Step 5: Commit** — `feat: layersOpen and theme fields saved in config/workspace.json`

### Task 2: Layers tab reopens its combinations

**Files:**
- Modify: `web/js/ui/layer-workspace.js` (restore on mount, report changes)
- Modify: `web/js/ui/layer-panel.js` (pass the restore list and save callback)
- Modify: `README.md` (Layers bullet: "reopens the combinations open last time")
- Test: `tests/browser/layers-selftest.html` (new checks; raise `min` in `tests/ui.test.js` accordingly)

**Interfaces:**
- Consumes: `data.layersOpen`, `setLayersOpen(data, list)` from Task 1.
- Produces: `mountWorkspace(root, { …existing, saved: Array<{id, expanded}>, remember: (list) => void })`. `remember` is called with the full current list (Map order = card order) after every `ensure` that creates a card, every close (×), every `expand` change and "Collapse all". In `layer-panel.js`: `saved: getData().layersOpen`, `remember: list => setData(setLayersOpen(getData(), list))`; skip the call when the list equals the stored one (avoid a save on every render).

Restore runs once at mount: `ensure(id)` + set `content.hidden = !expanded` for each saved entry, without calling `request`/`reveal` and without `remember`. Reading then happens through the existing `load()` when the tab is shown (it already reads only expanded, unread cards).

- [ ] **Step 1: Write the failing browser checks**

Restoring happens at start-up, so it needs its own page: `tests/browser/layers-reopen-selftest.html`, built like `layers-selftest.html`, listed in `PAGES` with `min: 6`. Seed localStorage with `view: 'layers'`, layers entries for A007 (mine) and A011, and `layersOpen: [{id:'A007',expanded:true},{id:'A011',expanded:false},{id:'A020',expanded:true}]`. Checks:
- `restored cards in saved order`: `.layer-card` ids = `A007,A011,A020`; A011 content hidden;
- `start-up sends no Program Change`: no `c3 ..` and no `b3 ..` in `SENT` after start-up;
- `only expanded cards are read`: `SENT` holds `1d` requests for A007 (`1d 20 07`) and A020 (`1d 20 14`), none for A011 (`1d 20 0b`);
- `my version shown on a restored card`: A007's lanes show the overridden value (use the same override pattern as `layers-selftest.html`, e.g. T1 top 71 → lane meta / bar reflects it);
- `close is remembered`: click A020's `.layer-remove` → `saved().layersOpen` ids = `A007,A011`;
- `expand is remembered`: click A011's `.layers-lcd` → `saved().layersOpen[1].expanded === true`; click `.collapse-all` → all `expanded === false`;
- `adding is remembered`: open A021 via `.layer-add` picker → last entry `{id:'A021', expanded:true}`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/ui.test.js`
Expected: the new page FAILs (no cards restored).

- [ ] **Step 3: Implement as described in Interfaces.**

- [ ] **Step 4: Run to verify they pass**

Run: `npm test`
Expected: all pass, including the unchanged `layers-selftest.html` (it seeds no `layersOpen`, so it still starts with "Pick a combination first").

- [ ] **Step 5: Commit** — `feat: Layers tab reopens the combinations open last time`

### Task 3: Theme choice, toggle and no light flash

**Files:**
- Create: `web/js/theme.js`
- Modify: `web/index.html` (inline pre-paint script in `<head>`, `#theme-toggle` button in `.connection` before `#play-toggle`)
- Modify: `web/js/app.js` (wire the toggle)
- Test: `tests/theme.test.js`

**Interfaces:**
- Consumes: `data.theme`, `setTheme(data, theme)` from Task 1.
- Produces (`theme.js`, pure apart from `applyTheme`):
  - `resolveTheme(choice: 'light'|'dark'|null, prefersDark: boolean) -> 'light'|'dark'`
  - `toggledChoice(shown: 'light'|'dark') -> 'light'|'dark'` (the opposite; the toggle always stores an explicit choice)
  - `applyTheme(doc: Document, shown: 'light'|'dark')` — sets `doc.documentElement.dataset.theme`, the toggle's text (`☾` when light is shown, `☀` when dark), `title`/`aria-label` "Switch to dark theme" / "Switch to light theme".
- `app.js`: on start apply `resolveTheme(data.theme, matchMedia('(prefers-color-scheme: dark)').matches)`; listen to that media query's `change` and re-apply only while `getData().theme === null`; toggle click → `setData(setTheme(getData(), toggledChoice(shown)))` and apply.
- Pre-paint script (inline, before the stylesheet link): reads `JSON.parse(localStorage.getItem('tritonle.v1'))?.theme`, falls back to the media query, sets `document.documentElement.dataset.theme`; wrapped in `try/catch` (corrupt storage → follow Windows).

- [ ] **Step 1: Write the failing tests** (`tests/theme.test.js`): `resolveTheme('dark', false) === 'dark'`, `resolveTheme('light', true) === 'light'`, `resolveTheme(null, true) === 'dark'`, `resolveTheme(null, false) === 'light'`; `toggledChoice('light') === 'dark'` and back; `applyTheme` on a minimal fake doc (`{ documentElement: { dataset: {} }, getElementById: () => btn }`) sets `dataset.theme` and the button text/label.
- [ ] **Step 2: Run** `node --test tests/theme.test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `theme.js`, the inline script, the button, the wiring.
- [ ] **Step 4: Run** `npm test` — Expected: all pass.
- [ ] **Step 5: Commit** — `feat: light/dark theme choice with header toggle`

### Task 4: Dark colours, piano unchanged

**Files:**
- Modify: `web/css/app.css`
- Create: `tests/browser/theme-selftest.html` (listed in `PAGES` in `tests/ui.test.js`, `min: 5`)

**Interfaces:**
- Consumes: `data-theme` on `<html>` from Task 3.

Approach: move the page's hard-coded surface/ink/border/gradient colours (header, tabs, config strip, cells, buttons, dialogs, context menu, lanes, layer cards/editor, song/program/listen panels, player dock chrome) onto CSS variables in `:root`; add `:root[data-theme="dark"] { … }` with the dark values ("black Korg panel": charcoal page ≈ `#1b1e21`, raised surfaces ≈ `#262a2e`, ink ≈ `#e3e7ea`, soft ink ≈ `#a3acb4`; LCD teal and LED red unchanged; `color-scheme: dark` so native controls and scrollbars follow). Exact values are the builder's, within the contrast rule. Do not edit any piano rule's colours; give `.piano` (and the player piano container) a dark frame only in the dark theme (border/box-shadow around the keyboard).

- [ ] **Step 1: Write the failing browser checks** (`theme-selftest.html`, real app with the fake MIDI port as in `ui-selftest.html`; render the Layers tab with one restored card so a piano and lanes exist, and open the 🎹 Play dock if present on the page):
  - `toggle switches theme and saves it`: click `#theme-toggle` → `<html data-theme>` flips and `saved().theme` equals it;
  - `piano keys identical in both themes`: for one white key, one black key and the red strip element, `getComputedStyle(...).backgroundColor + backgroundImage + borderColor` are equal in light and dark;
  - `dark: readable text`: in dark, contrast(color, effective background) ≥ 4.5 for `body`, `.tab`, `.tab.active`, `.pick` (a combination cell), `.lane-label`, `button.quiet`, `#config-status` (write a small `contrast(rgbA, rgbB)` helper and walk up parents for the first non-transparent background);
  - `dark: page is dark`: `body` background luminance < 0.1;
  - `light unchanged`: in light, `body` background is still `rgb(211, 215, 219)` (`#d3d7db`).
- [ ] **Step 2: Run** `node --test tests/ui.test.js` — Expected: dark checks FAIL.
- [ ] **Step 3: Implement the CSS.**
- [ ] **Step 4: Run** `npm test` — Expected: all pass. Then take headless Chrome screenshots of the theme self-test page in both themes (Combinations and Layers tab), look at them, and fix anything that looks off (leftover light boxes, invisible borders).
- [ ] **Step 5: Commit** — `feat: dark theme colours; piano keeps its look`
