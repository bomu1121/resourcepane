# Changelog

## 0.2.0 - 2026-12-08

- Migrated to the generic Wensu `pane:` protocol: `context: "workbench"` plus `resource.read` / `resource.write` capabilities.
- Panel now declares `minAppVersion` and uses the shared zero-dependency SDK (`src/lib/wensu-pane.ts`).
- Old `resourcepane:` messages are gone; install 0.2.0 with Wensu 0.1.0 or newer.

## 0.1.0 - 2026-12-08

- First standalone ResourcePane plugin for Wensu.
- Process-tree snapshot cards, sparklines, process detail, command-impact table, panel-session table, worker baseline, benchmark and two-step clear.
- Narrow host RPC over `resourcepane:*` messages with `resources:read` / `resources:write`.
- Local install script and release package (`resourcepane.workbench-<version>.zip`).
