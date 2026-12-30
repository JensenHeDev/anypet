# AnyPet 技术文档 · Technical documentation

[中文指南](../README.md) · [English guide](../README.en.md) · [v1.8.0 下载和升级](./releases/v1.8.0.md) · [验收范围](./releases/v1.8.0-validation.zh-CN.md) · [English technical overview](#architecture-and-storage)

## 从 v1.4.0 升级

v1.4.1 至 v1.7.0 是开发期间的本地候选版，功能已合并到 v1.8.0。用户可以直接升级，无需逐个安装。先从托盘退出并私下备份存档。从 v1.4.0 或更早版本升级时，请按[手动校验步骤](./releases/v1.8.0.md#从旧版升级)核对安装包。安装包未签名。

| 功能 | 关键实现 | 设计和验证 |
| --- | --- | --- |
| 迁移、快照、更新校验 | [petStore](../electron/petStore.ts) · [snapshots](../electron/snapshots.ts) · [updateIntegrity](../electron/updateIntegrity.ts) | [v1.4.1](./releases/v1.4.1.md) · [旧版基线](./releases/v1.4.0.md) |
| 图片和配置隔离 | [petImages](../electron/petImages.ts) · [windowState](../electron/windowState.ts) · [aiCredentials](../electron/aiCredentials.ts) | [v1.4.2](./releases/v1.4.2.md) · [性能报告](./releases/v1.4.2-validation.zh-CN.md) · [原始计数](./releases/v1.4.2-benchmark.json) |
| 七天回忆与邀玩 | [memoryStore](../electron/memoryStore.ts) · [invitations](../electron/invitations.ts) · [MemoryPanel](../src/studio/MemoryPanel.tsx) | [v1.5.0](./releases/v1.5.0.md) · [验收](./releases/v1.5.0-validation.zh-CN.md) · [试用方案](./releases/v1.5.0-trial.zh-CN.md) |
| 选屏、活动区与专注 | [stageLayout](../electron/stageLayout.ts) · [reminderScheduler](../electron/reminderScheduler.ts) · [StageApp](../src/stage/StageApp.tsx) | [v1.6.0](./releases/v1.6.0.md) · [验收](./releases/v1.6.0-validation.zh-CN.md) |
| 草稿、姿态、离线工坊 | [draftStore](../electron/draftStore.ts) · [poseAlignment](../src/studio/poseAlignment.ts) · [modelCache](../src/studio/modelCache.ts) | [v1.7.0](./releases/v1.7.0.md) · [验收](./releases/v1.7.0-validation.zh-CN.md) |
| 双宠接球与选择导入 | [ToyManager](../src/stage/ToyManager.ts) · [CatchPicker](../src/stage/CatchPicker.tsx) · [petPack](../electron/petPack.ts) · [packCommit](../electron/packCommit.ts) | [v1.8.0](./releases/v1.8.0.md) · [六版回归](./releases/v1.8.0-validation.zh-CN.md) |

## 数据与恢复

Windows 存档在 `%APPDATA%\anypet-desktop\anypet-data`。请勿将这个目录上传到 GitHub 或附在公开问题里。

- `state.json` 和 `pets/` 分别保存索引与素材。新图片校验后才替换索引。升级和恢复前会留存快照。缺图可以单独修复。恢复前先保留问题存档副本，回退前先恢复兼容备份。
- `progress.json` 保存成长，短时间内的更新合并写入。正常退出会刷新。异常退出可能丢失最后一批尚未提交的互动。
- `memory.json` 保存近期回忆和按两个稳定 ID 配对的局数。清除回忆保留局数，删除主宠会清理相关配对。两只主宠完成第三局时庆祝一次。
- `stage-layout.json` 和 `drafts/` 独立于衣柜快照。草稿可能含原照，需要在草稿箱单独删除。智能抠图模型缓存位于工坊的 IndexedDB。
- 分享使用 v1 文件。预览只提供缩略图和可选内容摘要。确认时由主进程消费该次预览，创建新 ID。原照、台词和成长按选择导入。导入中断时依据 `pending-pack.json` 恢复，索引提交前仅撤销本次新增内容。

## 构建和验证

在 Windows x64、Node.js 22 环境中依次运行以下命令。测试使用隔离目录。构建脚本不自动发布。

```powershell
npm ci
npm test
npx --no-install tsc --noEmit -p tsconfig.json
npx --no-install tsc --noEmit -p tsconfig.electron.json
npm run test:desktop
npm run docs:render
npm run dist
npm run release:verify
```

[发布检查脚本](../scripts/release.mjs)核对版本、说明、归档和摘要。每次重新打包都要使用同次生成的安装包、blockmap 和清单。公开上传后可运行 `npm run release:readback -- v1.8.0`，与该次构建的本地文件比较。另见[开发路线图](./roadmap.zh-CN.md)与[本地接力流程](./upgrade-relay.zh-CN.md)。接力脚本只供维护者使用，安装与运行桌宠无需接力环境。

## Architecture and storage

Electron's [main process](../electron/main.ts) owns the tray, shortcuts, timers, updates and disk writes. [Preload](../electron/preload.ts) exposes a limited bridge. [IPC handlers](../electron/windowIpc.ts) check which window and frame sent a request. The stage receives active pets and rendering settings. Studio gets wardrobe thumbnails and requests individual originals for editing or explicitly selected exports.

The wardrobe index references separate image files. Growth and local memories have independent recovery options. Layout and drafts survive wardrobe recovery. Back up the entire data directory privately before upgrading. Restore a compatible backup before downgrading. A shared pet is a new identity. Pair totals, memories, invitations, drafts and credentials stay on the source device.

The commands above run unit tests, type checks, desktop tests, documentation rendering and a local Windows build. The updater verifies the official manifest after downloading, when reusing a cached file and before starting installation. Users on v1.4.0 or earlier should [verify the file manually](./releases/v1.8.0.md#english). The installer is unsigned. Physical Windows installation, real multi-monitor behavior and the seven-day trial are separate from automated testing.
