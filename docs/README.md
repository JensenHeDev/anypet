# AnyPet 技术文档 · Technical documentation

[中文指南](../README.md) · [English guide](../README.en.md) · [v1.8.2 下载和升级](./releases/v1.8.2.md) · [v1.8.0 验收范围](./releases/v1.8.0-validation.zh-CN.md) · [English technical documentation](./README.en.md)

## 界面语言

在工坊顶栏打开地球图标，进入**设置 → 语言**。从 v1.8.2 开始，Windows 安装版和源码版都支持简体中文和英文。

- [PetStore](../electron/petStore.ts) 仅在首次创建存档时读取系统区域。英文区域采用 `en-US`，其余采用 `zh-CN`。旧索引缺少语言或值无效时使用中文。选择保存在 `state.json` 的 `settings.language` 中，恢复完整快照也会恢复对应的偏好。
- [窗口状态](../electron/windowState.ts) 向工坊和舞台广播同一偏好。启动时主进程把语言传给窗口，恢复模式无需读取损坏的衣柜。托盘菜单和后续系统通知使用同一份[英文目录](../src/shared/i18n.ts)。
- [渲染层](../src/i18n.tsx) 只处理产品文案。新增模板时用当前语言填入初始消息。宠物名、草稿名、台词、已保存的提醒和导入内容保持原文。修改语言不需要联网，也不会调用图像服务。
- [语言测试](../tests/i18n.test.ts)、[存档测试](../tests/petStore.test.ts)和[桌面场景](../tests/desktop.cjs)覆盖参数保留、旧存档、窗口同步和重新打开存档。

## 升级到 v1.8.2

旧版用户可以点击工坊顶栏的版本号检查更新。从 v1.4.0 也可以直接升级，无需逐个安装中间版本。先从托盘退出并私下备份存档。从 v1.4.0 或更早版本升级时，请按[手动校验步骤](./releases/v1.8.2.md#从旧版升级)核对安装包。安装包未签名。

| 功能 | 关键实现 | 设计和验证 |
| --- | --- | --- |
| 迁移、快照、更新校验 | [petStore](../electron/petStore.ts) · [snapshots](../electron/snapshots.ts) · [updateIntegrity](../electron/updateIntegrity.ts) | [v1.4.1](./releases/v1.4.1.md) · [旧版基线](./releases/v1.4.0.md) |
| 图片和配置隔离 | [petImages](../electron/petImages.ts) · [windowState](../electron/windowState.ts) · [aiCredentials](../electron/aiCredentials.ts) | [v1.4.2](./releases/v1.4.2.md) · [性能报告](./releases/v1.4.2-validation.zh-CN.md) · [原始计数](./releases/v1.4.2-benchmark.json) |
| 七天回忆与邀玩 | [memoryStore](../electron/memoryStore.ts) · [invitations](../electron/invitations.ts) · [MemoryPanel](../src/studio/MemoryPanel.tsx) | [v1.5.0](./releases/v1.5.0.md) · [验收](./releases/v1.5.0-validation.zh-CN.md) · [试用方案](./releases/v1.5.0-trial.zh-CN.md) |
| 选屏、活动区与专注 | [stageLayout](../electron/stageLayout.ts) · [reminderScheduler](../electron/reminderScheduler.ts) · [StageApp](../src/stage/StageApp.tsx) | [v1.6.0](./releases/v1.6.0.md) · [验收](./releases/v1.6.0-validation.zh-CN.md) |
| 草稿、姿态、离线工坊 | [draftStore](../electron/draftStore.ts) · [poseAlignment](../src/studio/poseAlignment.ts) · [modelCache](../src/studio/modelCache.ts) | [v1.7.0](./releases/v1.7.0.md) · [验收](./releases/v1.7.0-validation.zh-CN.md) |
| 双宠接球与选择导入 | [ToyManager](../src/stage/ToyManager.ts) · [CatchPicker](../src/stage/CatchPicker.tsx) · [petPack](../electron/petPack.ts) · [packCommit](../electron/packCommit.ts) | [v1.8.0](./releases/v1.8.0.md) · [六版回归](./releases/v1.8.0-validation.zh-CN.md) |
| 衣柜批量操作、提醒模板与番茄钟 | [petStore](../electron/petStore.ts) · [reminderTemplates](../src/shared/reminderTemplates.ts) · [Pomodoro](../src/studio/Pomodoro.tsx) | [存档测试](../tests/petStore.test.ts) · [工坊回归](../tests/desktop-workshop.cjs) |
| 中英文切换 | [英文目录](../src/shared/i18n.ts) · [设置](../src/studio/SettingsModal.tsx) | [v1.8.2](./releases/v1.8.2.md) · [语言测试](../tests/i18n.test.ts) |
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

设置 `ANYPET_DOC_SHOTS=1` 会生成两种语言的档案与菜单截图。只需更新英文截图时改用 `en`。不设置该变量时，桌面测试不会改动文档截图。`docs:render` 使用对应语言的截图生成两张头图和两张海报，并检查文字宽度。

[发布检查脚本](../scripts/release.mjs)核对版本、说明、归档和摘要。每次重新打包都要使用同次生成的安装包、blockmap 和清单。公开上传后可运行 `npm run release:readback -- v1.8.2`，与该次构建的本地文件比较。另见[开发路线图](./roadmap.zh-CN.md)与[本地接力流程](./upgrade-relay.zh-CN.md)。接力脚本只供维护者使用，安装与运行桌宠无需接力环境。

## Architecture and storage

[English technical documentation](./README.en.md#architecture-and-storage) · [Language settings](./README.en.md#language-settings) · [Roadmap](./roadmap.en.md)
