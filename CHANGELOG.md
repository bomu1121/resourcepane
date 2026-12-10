# Changelog

## 0.3.0 - 2026-12-11

- Reworked the page around the question "which plugin is costing me resources": the default view is a conclusion strip plus a master-detail plugin impact list, not a stack of six equal KPI cards.
- Split the dashboard into `插件影响 / 应用占用 / 采样记录`. Process detail is collapsed by default and raw command/panel samples live behind their own view; measurement notes are disclosures.
- Replaced colored impact pills and dense tables with main-site tokens: serif page/detail titles, neutral selected rows, 34px underline tabs, 7/8px radii, and one severity dot per item.
- Samples left behind by uninstalled or test plugins are labeled `已移除，仅历史样本`, sorted after live plugins, and excluded from the current verdict.
- Updated `npm run verify` to check the default plugin view, the six application metrics, the records view, narrow stacking, benchmark and the two-step clear.
- Fixed the page scroll container: `.rp-page` now uses `border-box`, so its top/bottom padding no longer makes the scroll area 76px taller than the iframe.
- Matched the host scrollbar: thin 10px bar, transparent track, host-provided thumb tokens, and `scrollbar-gutter: stable` to prevent horizontal shifts as data loads.

## 0.2.0 - 2026-12-08

- Migrated to the generic Wensu `pane:` protocol: `context: "workbench"` plus `resource.read` / `resource.write` capabilities.
- Panel now declares `minAppVersion` and uses the shared zero-dependency SDK (`src/lib/wensu-pane.ts`).
- Old `resourcepane:` messages are gone; install 0.2.0 with Wensu 0.1.0 or newer.

## 0.1.0 - 2026-12-08

- First standalone ResourcePane plugin for Wensu.
- Process-tree snapshot cards, sparklines, process detail, command-impact table, panel-session table, worker baseline, benchmark and two-step clear.
- Narrow host RPC over `resourcepane:*` messages with `resources:read` / `resources:write`.
- Local install script and release package (`resourcepane.workbench-<version>.zip`).
