# MG-CropDeletingTool

> **Disclaimer:** This mod is made for the game *Magic Garden* by Magic Circle. It is provided as-is, with no warranty: I take no responsibility if a crop gets deleted by mistake while using this tool. Use at your own risk.

MG-CropDeletingTool is a browser userscript (Tampermonkey/Greasemonkey) written in TypeScript that lets you clear out crops in bulk in the browser-based gardening game *Magic Garden*. It injects a small floating toggle button that expands into a control panel: turn on selection mode, click the planted tiles you want gone directly in your garden, then delete them all with your Shovel in one go instead of digging up each one by hand.

Under the hood it hooks the page's `WebSocket` to find the game's live connection and reaches into the game's own Pixi/engine systems (`tapToMove`, `tileSystem`, `worldTapRouter`) to hit-test clicks against farm tiles, the same way the game itself figures out which tile you tapped. Deletion is done by sending the game's own `RemoveGardenObject` action once per selected tile.

## Features

- Floating toggle button + panel, both draggable (click vs. drag is distinguished by movement threshold, so dragging never also opens/closes the panel).
- Toggle button position and open/closed panel position are remembered across page reloads (stored in `localStorage` as a relative fraction of the viewport, so resizing the window keeps them anchored and on-screen).
- Toggle button can be switched between **draggable** (default corner placement, movable) and **fixed** (pinned at a fixed `left`/`bottom` offset, not draggable) from a checkbox in the panel.
- **Main** and **Settings** tabs, so the tile selection/deletion controls stay separate from configuration.
- Click-to-select tiles in your own garden, with a highlighted marker drawn on each selected tile (cloned from the game's own tile-hover graphic) and a running list of what's selected in the panel.
- Restricted to your own garden tiles: clicking a tile you don't own, or an empty tile, is rejected with a toast instead of silently doing nothing.
- Shovel gating: the delete button is disabled unless a Shovel (`itemType: "Tool"`, `toolId: "Shovel"`) is actually present in your inventory.
- Two-step "click again to confirm" delete button, since clearing tiles is irreversible.
- Before sending each removal, the tile is re-checked against what was selected (species/object type), so a tile that changed in the meantime (harvested, regrown, replaced) is skipped instead of blindly cleared.
- After sending, the tile is polled until the game confirms it actually cleared, so the final summary distinguishes deleted / skipped / not-confirmed tiles instead of assuming every send worked.
- Configurable open/close hotkey for the panel (default **Shift+Delete**); **Esc** always closes the panel too.
- "Keep tiles selected when closing" setting — when off, closing the panel also clears the current selection (and its in-game highlights).

## Supported in

- ✅ Magic Garden (web)
- ✅ Discord (web)
- ❌ Discord (app) — desktop/mobile clients don't support userscript managers

(see the exact matched URLs in `meta.userscript.js`)

## Installing the userscript

1. Install a userscript manager in your browser (e.g. [Tampermonkey](https://www.tampermonkey.net/)).
2. Open `dist/crop-deleting-tool.min.user.js` (already built and committed to this repo) in your browser, or build it yourself (see below); Tampermonkey will prompt to install it.
3. Visit one of the supported sites above — the toggle button should appear in the bottom-right corner of the page.

## Development

Requires Node.js (with npm).

```bash
npm install     # install dependencies
npm run build   # one-off production build -> dist/crop-deleting-tool.min.user.js
npm run watch   # rebuild on every change -> dist/crop-deleting-tool.dev.user.js (inline sourcemaps)
npm run serve   # serve dist/ at http://localhost:5175 (CORS enabled)
```

The build is a single esbuild bundle (see `esbuild.config.mjs`) with `src/main.ts` as its entry point; the resulting bundle is prefixed with the userscript metadata block from `meta.userscript.js` and written to `dist/`.

While developing, run `npm run watch` and reinstall/reload `dist/crop-deleting-tool.dev.user.js` in your userscript manager after each change (or point the userscript manager at `npm run serve`'s URL, if your manager supports remote updates).

## Project structure

```
meta.userscript.js      Userscript metadata block (@name, @match, @grant, ...), prepended to the build output
esbuild.config.mjs      Build script (esbuild bundle + metadata prepend, prod and --watch modes)
src/
  main.ts               Entry point: installs the WebSocket hook, the farm-systems capture, and mounts the UI
  core/
    state.ts             Captured sockets/workers
    parse.ts             WS payload parsing
    sendToGame.ts         sendToGame() - sends a command on the game's own room WebSocket
    farmSystems.ts        Captures tapToMove/tileSystem/worldTapRouter + inventory, hit-tests clicks against tiles
  hooks/wsHook.ts         Wraps the page's WebSocket constructor to capture the game's live connection
  services/
    tileSelector.ts        Click-to-select tile state + in-game highlight markers
    cropDeleter.ts          Sends RemoveGardenObject per selected tile, with pre-check and post-send confirmation
  ui/                     Floating toggle button, tabbed panel, and toast notifications
  utils/page-context.ts   Access to the real page `window` vs. the userscript's sandboxed window
```

## Found a bug?

If you run into a bug, reach out to me on Discord: **joshueke**.
