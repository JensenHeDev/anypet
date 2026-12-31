# AnyPet technical documentation

[简体中文](./README.md) · [User guide](../README.en.md) · [Roadmap](./roadmap.en.md) · [Windows downloads and release notes](./releases/v1.8.2.md#english)

## Language settings

Select the globe in the Studio toolbar, then **Settings → Language**. Choose **English** or **简体中文**. Both languages are included in the Windows installer and source builds starting with v1.8.2.

- [PetStore](../electron/petStore.ts) checks the system locale when it creates a wardrobe. English locales start in `en-US`. Other locales start in `zh-CN`. An existing index with a missing or invalid preference stays in Chinese. The choice lives in `state.json` under `settings.language`. Restoring a full snapshot also restores its preference.
- The [main process](../electron/main.ts) passes the starting language to each window. Recovery can open without loading a damaged index. [Window state](../electron/windowState.ts) keeps Studio and the stage in sync. The tray and subsequent system notifications use the same [catalog](../src/shared/i18n.ts).
- [Renderer components](../src/i18n.tsx) translate interface text and insert names as values. Pet names, custom lines, draft names, imported content and saved reminders retain their original spelling. A reminder template takes the current language when you add it. Switching languages works offline and makes no request to an image provider.
- [Language tests](../tests/i18n.test.ts) cover formatting and locale selection. [Store tests](../tests/petStore.test.ts) cover older saves and reopening a wardrobe. The [main-process tests](../tests/desktop-main.cjs) simulate the tray and notifications. [Electron scenarios](../tests/desktop.cjs) switch both windows while they are open.

## Upgrading to v1.8.2

From an earlier release, select the version number in Studio to check for updates. You can also upgrade directly from v1.4.0. Exit from the tray and make a private backup first. The installer is unsigned. When upgrading from v1.4.0 or earlier, [check the SHA-256 digest manually](./releases/v1.8.2.md#english).

| Area | Implementation | Release history and checks |
| --- | --- | --- |
| Recovery and updates | [Store](../electron/petStore.ts) · [Snapshots](../electron/snapshots.ts) · [Installer integrity](../electron/updateIntegrity.ts) | [v1.4.1](./releases/v1.4.1.md) · [Original baseline](./releases/v1.4.0.md) |
| Images and privacy | [Images](../electron/petImages.ts) · [Window data](../electron/windowState.ts) · [Provider settings](../electron/aiCredentials.ts) | [v1.4.2](./releases/v1.4.2.md) · [Measurements](./releases/v1.4.2-validation.zh-CN.md) · [Raw counts](./releases/v1.4.2-benchmark.json) |
| Memory and invitations | [History](../electron/memoryStore.ts) · [Invitations](../electron/invitations.ts) · [Profile](../src/studio/MemoryPanel.tsx) | [v1.5.0](./releases/v1.5.0.md) · [Validation](./releases/v1.5.0-validation.zh-CN.md) · [Trial plan](./releases/v1.5.0-trial.zh-CN.md) |
| Displays, play area and focus | [Layout](../electron/stageLayout.ts) · [Scheduler](../electron/reminderScheduler.ts) · [Stage](../src/stage/StageApp.tsx) | [v1.6.0](./releases/v1.6.0.md) · [Validation](./releases/v1.6.0-validation.zh-CN.md) |
| Drafts and offline editing | [Drafts](../electron/draftStore.ts) · [Alignment](../src/studio/poseAlignment.ts) · [Model cache](../src/studio/modelCache.ts) | [v1.7.0](./releases/v1.7.0.md) · [Validation](./releases/v1.7.0-validation.zh-CN.md) |
| Catch and sharing | [Toys](../src/stage/ToyManager.ts) · [Partner picker](../src/stage/CatchPicker.tsx) · [Packs](../electron/petPack.ts) · [Import](../electron/packCommit.ts) | [v1.8.0](./releases/v1.8.0.md) · [Six-version regression report](./releases/v1.8.0-validation.zh-CN.md) |
| Batch controls and reminders | [Store](../electron/petStore.ts) · [Templates](../src/shared/reminderTemplates.ts) · [Pomodoro](../src/studio/Pomodoro.tsx) | [v1.8.1](./releases/v1.8.1.md#english) · [Studio scenarios](../tests/desktop-workshop.cjs) |
| Language settings | [Catalog](../src/shared/i18n.ts) · [Settings](../src/studio/SettingsModal.tsx) | [v1.8.2](./releases/v1.8.2.md#english) · [Language tests](../tests/i18n.test.ts) |
| Local inference | [Download](../src/studio/modelDownload.ts) · [Worker](../src/studio/cutout.worker.ts) | [Offline tests](../tests/offlineWorkshop.test.ts) |

The historical validation reports and trial plan are in Chinese.

## Reminders, play and local cutout

**Reminders → Add from template** creates a separate draft for lunch, leaving work, bedtime or water. Choose **Save reminder settings** to apply it. Migration drops a legacy preset only if it is disabled and still matches every original field.

Right-click a pet and expand **Interaction** to configure collisions, greetings and group play. With two available pets, choose **Sneak up on a pet** to start an ambush.

AI cutout downloads up to four model parts at once. A worker runs inference locally and shuts down after two idle minutes. Clearing the model cache leaves the wardrobe and drafts intact. The next AI cutout needs a connection. For online redraw, check **API settings → Advanced provider settings**, then review the destination, model and image before confirming. The provider may charge for each request.

## Architecture and storage

On Windows, the private data directory is `%APPDATA%\anypet-desktop\anypet-data`. Keep this directory out of public issue reports and repositories.

| Location | Contents and recovery behavior |
| --- | --- |
| `state.json` and `pets/` | The index references validated images. The app saves snapshots before migration and recovery. Repair a missing image individually. Keep a copy of the damaged save and restore a compatible backup before downgrading. |
| `progress.json` | Bond and lifetime activity updates are batched and flushed on normal exit. An abrupt shutdown may lose the last pending batch. |
| `memory.json` | Recent memories and completed games by stable pair ID. Clearing memories keeps pair totals. Deleting either main pet removes its pairs. Each pair celebrates once at three rounds. |
| `stage-layout.json` and `drafts/` | These survive wardrobe recovery. Drafts may contain originals. Delete them separately in Drafts. Studio keeps the cutout model in IndexedDB. |
| `pending-pack.json` | Recovery record for an interrupted v1 import. Until the new index is committed, rollback removes only the new files from that import. |

A sharing preview exposes thumbnails and a summary of available extras. The main process consumes the preview once, assigns a new ID and imports the selected content. A recipient can opt into the original photo, lines and progress when present.

## Build and validation

Use Windows x64 and Node.js 22.12 or later in the 22.x series. From the repository root, run the following in PowerShell. The tests use isolated data directories.

```powershell
npm ci
npm test
npx --no-install tsc --noEmit -p tsconfig.json
npx --no-install tsc --noEmit -p tsconfig.electron.json
$env:ANYPET_DOC_SHOTS = '1'
try { npm run test:desktop } finally { Remove-Item Env:ANYPET_DOC_SHOTS }
npm run docs:render
npm run dist
npm run release:verify
```

Leave `ANYPET_DOC_SHOTS` unset for routine tests. Use `1` to refresh both languages or `en` for English only. [The renderer](../scripts/render-docs.cjs) uses matching screenshots for each poster and checks text widths across both posters and headers.

[Release checks](../scripts/release.mjs) verify the version, documentation, packaged app and checksums. Keep the installer, blockmap and manifest from the same build together. Packaging runs locally without publishing. After an upload, compare the published files with that exact build using `npm run release:readback -- v1.8.2` for this tag. Record real installations, physical display changes and longer trials separately from offscreen checks.
