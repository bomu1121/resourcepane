# Releasing

ResourcePane is distributed as a plugin directory package, not through npm. Wensu scans `%APPDATA%\com.yebian.notes\plugins\resourcepane.workbench\`; it has no remote marketplace or URL installer yet.

## Repository shape

Recommended GitHub repository:

| Field | Value |
| --- | --- |
| Owner | the same account or org that publishes Wensu plugins |
| Name | `resourcepane` |
| Visibility | public if the plugin is public; private if it is internal |
| Default branch | `main` |
| Topics | `wensu-plugin`, `tauri`, `preact`, `observability`, `windows` |
| License | MIT |

Keep one plugin per repository. A later plugin collection can use a monorepo, but this plugin's release cadence is independent of Wensu.

## Creating the GitHub repository

After the first commit:

```powershell
git branch -M main
git remote add origin https://github.com/<owner>/resourcepane.git
git push -u origin main
```

Or create and push in one step with GitHub CLI:

```powershell
gh repo create <owner>/resourcepane --public --source . --remote origin --description "Resource and plugin-impact monitor for Wensu" --push
```

Use `--private` instead of `--public` if the plugin is internal. Do not add the Wensu repository as a submodule or subtree; the plugin consumes a stable host RPC contract, not host source.

## Versioning

`package.json` and `plugin/plugin.json` must carry the same `x.y.z` version. A release tag is `v<version>`, for example `v0.1.0`; `tools/package.mjs` rejects a tag that does not match.

## Release steps

```powershell
cd D:\Develop\resourcepane
npm ci
npm run verify
npm run package

git add .
git commit -m "release: v0.1.0"
git tag v0.1.0
git push origin main --tags
```

Pushing the tag runs `.github/workflows/release.yml`, which verifies, builds, packages and attaches:

- `resourcepane.workbench-<version>.zip`
- `resourcepane.workbench-<version>.zip.sha256`
- `registry.json` (host update-check metadata)

The ZIP contains a top-level `resourcepane.workbench/` directory with `plugin.json`, `main.js` and `site/`. Users extract it into `%APPDATA%\com.yebian.notes\plugins\` so the folder name matches the plugin id.

## Manifest metadata

The release workflow injects `repository` from `github.repository`. To show a repository link in the local plugin page during development, add the final `https://github.com/...` URL to `plugin/plugin.json`; the host only accepts HTTPS.

## Update registry

`plugin/plugin.json` declares a stable HTTPS registry URL:

```text
https://github.com/bomu1121/resourcepane/releases/latest/download/registry.json
```

`npm run package` computes SHA256 from the actual ZIP and writes `dist/registry.json` with `id`, `version`, `zip`, `sha256` and `minAppVersion`. Wensu reads this file from the plugin page ("检查更新") and only shows the version difference; it does not download or install automatically. When the selected ZIP has a sibling `.sha256`, Wensu verifies it before replacing the current plugin.

Publish the ZIP, `.sha256` and `registry.json` together. If an older release has no registry asset, the stable latest URL returns 404 until a new release is published or the asset is uploaded manually.

## What is not supported yet

- No marketplace, download counts or signatures.
- No direct install from a URL; users download and extract the ZIP.
- Update checks are read-only: no automatic ZIP download or install. Replacing the directory keeps `state.json` (enabled state, permissions, settings) because that file lives one level above the plugin folder.
