# AGENTS.md

## Commands

- Use `pnpm install`; the lockfile is `pnpm-lock.yaml` and `.npmrc` enables `shamefully-hoist` plus Electron mirrors.
- Run the app with `pnpm dev` (`electron-vite dev`).
- Focused verification: `pnpm lint`, `pnpm typecheck:node`, `pnpm typecheck:web`, or `pnpm typecheck`.
- Production build is `pnpm build`, which runs both typechecks before `electron-vite build`.
- Platform packaging commands are `pnpm build:win`, `pnpm build:mac`, `pnpm build:linux`; only the Windows packaging script runs the full `pnpm build` first.
- There is no test script or CI workflow in this repo; use lint/typecheck/build as verification.

## Architecture

- Electron main process entrypoint: `src/main/index.ts`; preload entrypoint: `src/preload/index.ts`; renderer entrypoint: `src/renderer/src/main.tsx`.
- Main creates one standard `BrowserWindow` and loads the renderer root URL/file directly.
- WebTorrent runs only in main via `src/main/torrent-manager.ts`; never import WebTorrent, Electron, `fs`, or `path` in renderer code.
- Keep WebTorrent on `1.x` unless the main build is changed to support its ESM dependency graph; `2.x/3.x` can crash Electron with `ERR_REQUIRE_ASYNC_MODULE`.
- Shared serializable torrent types and IPC channel constants live in `src/shared/torrent.ts`.
- `@renderer/*` resolves to `src/renderer/src/*` in both `electron.vite.config.ts` and `tsconfig.web.json`.
- TypeScript is split: `tsconfig.node.json` covers `electron.vite.config.*`, `src/main/**/*`, and `src/preload/**/*`; `tsconfig.web.json` covers renderer files plus `src/preload/*.d.ts`.

## Electron/Platform Gotchas

- The previous floating pad, tray, keyboard simulation, and config IPC logic has been removed.
- Renderer torrent access goes through the limited `window.torrent` preload API; do not expose raw `ipcRenderer`.
- Torrent settings and sessions persist in `app.getPath('userData')/torrent-client-state.json`.

## Style

- Prettier settings are single quotes, no semicolons, print width 100, and no trailing commas.
- ESLint ignores `node_modules`, `dist`, and `out`, and uses Electron Toolkit TS, React, React Hooks, React Refresh, and Prettier configs.
