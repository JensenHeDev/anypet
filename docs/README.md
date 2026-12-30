# AnyPet 技术文档 · Technical documentation

[中文指南](../README.md) · [English guide](../README.en.md) · [v1.8.1 下载和升级](./releases/v1.8.1.md) · [v1.8.0 验收范围](./releases/v1.8.0-validation.zh-CN.md) · [English technical overview](#architecture-and-storage)

## 升级到 v1.8.1

v1.8.0 用户可以点击工坊顶栏的版本号检查更新。从 v1.4.0 也可以直接升级，无需逐个安装中间版本。先从托盘退出并私下备份存档。从 v1.4.0 或更早版本升级时，请按[手动校验步骤](./releases/v1.8.1.md#从旧版升级)核对安装包。安装包未签名。

| 功能 | 关键实现 | 设计和验证 |
| --- | --- | --- |
| 迁移、快照、更新校验 | [petStore](../electron/petStore.ts) · [snapshots](../electron/snapshots.ts) · [updateIntegrity](../electron/updateIntegrity.ts) | [v1.4.1](./releases/v1.4.1.md) · [旧版基线](./releases/v1.4.0.md) |
| 图片和配置隔离 | [petImages](../electron/petImages.ts) · [windowState](../electron/windowState.ts) · [aiCredentials](../electron/aiCredentials.ts) | [v1.4.2](./releases/v1.4.2.md) · [性能报告](./releases/v1.4.2-validation.zh-CN.md) · [原始计数](./releases/v1.4.2-benchmark.json) |
| 七天回忆与邀玩 | [memoryStore](../electron/memoryStore.ts) · [invitations](../electron/invitations.ts) · [MemoryPanel](../src/studio/MemoryPanel.tsx) | [v1.5.0](./releases/v1.5.0.md) · [验收](./releases/v1.5.0-validation.zh-CN.md) · [试用方案](./releases/v1.5.0-trial.zh-CN.md) |
| 选屏、活动区与专注 | [stageLayout](../electron/stageLayout.ts) · [reminderScheduler](../electron/reminderScheduler.ts) · [StageApp](../src/stage/StageApp.tsx) | [v1.6.0](./releases/v1.6.0.md) · [验收](./releases/v1.6.0-validation.zh-CN.md) |
| 草稿、姿态、离线工坊 | [draftStore](../electron/draftStore.ts) · [poseAlignment](../src/studio/poseAlignment.ts) · [modelCache](../src/studio/modelCache.ts) | [v1.7.0](./releases/v1.7.0.md) · [验收](./releases/v1.7.0-validation.zh-CN.md) |
| 双宠接球与选择导入 | [ToyManager](../src/stage/ToyManager.ts) · [CatchPicker](../src/stage/CatchPicker.tsx) · [petPack](../electron/petPack.ts) · [packCommit](../electron/packCommit.ts) | [v1.8.0](./releases/v1.8.0.md) · [六版回归](./releases/v1.8.0-validation.zh-CN.md) |
| 衣柜批量操作、提醒模板与番茄钟 | [petStore](../electron/petStore.ts) · [reminderTemplates](../src/shared/reminderTemplates.ts) · [Pomodoro](../src/studio/Pomodoro.tsx) | [存档测试](../tests/petStore.test.ts) · [工坊回归](../tests/desktop-workshop.cjs) |
| 模型缓存与后台推理 | [modelDownload](../src/studio/modelDownload.ts) · [cutout.worker](../src/studio/cutout.worker.ts) | [离线测试](../tests/offlineWorkshop.test.ts) |

## 提醒、互动和本地抠图

- 从「提醒 → 从模板添加」选择午餐、下班、睡觉或喝水。每次添加都生成独立的草稿，点「保存提醒设置」后生效。旧版预置规则只有在仍关闭且所有字段都与初始值相同时才会从列表移除。
- 右键桌宠展开「互动」可设置碰撞、主动问候和自动打闹。有两只或更多桌宠时，还可选择「立刻偷袭其他桌宠」。
- 本地抠图最多同时下载四个模型分片，在独立线程推理。闲置两分钟后释放推理线程。清除缓存后，下次智能抠图需要联网下载模型，衣柜与草稿不受影响。
- 在「API 设置」中展开「高级服务商配置」可切换服务商、模型和接收地址。在线重绘需确认图片与接收方，可能产生费用。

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
$env:ANYPET_DOC_SHOTS = '1'
npm run test:desktop
Remove-Item Env:ANYPET_DOC_SHOTS
npm run docs:render
npm run dist
npm run release:verify
```

[发布检查脚本](../scripts/release.mjs)核对版本、说明、归档和摘要。每次重新打包都要使用同次生成的安装包、blockmap 和清单。公开上传后可运行 `npm run release:readback -- v1.8.1`，与该次构建的本地文件比较。另见[开发路线图](./roadmap.zh-CN.md)与[本地接力流程](./upgrade-relay.zh-CN.md)。接力脚本只供维护者使用，安装与运行桌宠无需接力环境。

## Architecture and storage

Electron's [main process](../electron/main.ts) owns the tray, shortcuts, timers, updates and disk writes. [Preload](../electron/preload.ts) exposes a limited bridge. [IPC handlers](../electron/windowIpc.ts) check which window and frame sent a request. The stage receives active pets and rendering settings. Studio gets wardrobe thumbnails and requests individual originals for editing or explicitly selected exports.

Use **提醒 → 从模板添加** for lunch, leaving work, bedtime or water breaks. Save to activate the new reminders. Upgrades preserve customized and enabled reminders. Right-click a pet and expand **互动** to adjust interaction settings or start an ambush with a second pet present.

Local cutout uses up to four simultaneous downloads and a worker that shuts down after two idle minutes. Clearing the model cache leaves pets and drafts intact. Online redraw is separate. Expand **高级服务商配置** under **API 设置** to edit the provider, model and endpoint.

The wardrobe index references separate image files. Growth and local memories have independent recovery options. Layout and drafts survive wardrobe recovery. Back up the entire data directory privately before upgrading. Restore a compatible backup before downgrading. A shared pet is a new identity. Pair totals, memories, invitations, drafts and credentials stay on the source device.

The commands above run unit tests, type checks, desktop tests, documentation rendering and a local Windows build. The updater verifies the official manifest after downloading, when reusing a cached file and before starting installation. Users on v1.4.0 or earlier should [verify the file manually](./releases/v1.8.1.md#english). The installer is unsigned. Physical Windows installation, real multi-monitor behavior and the seven-day trial are separate from automated testing.
