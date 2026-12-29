<div align="center">

<img src="./docs/assets/anypet-social-preview.png" alt="万物桌宠 AnyPet v1.4.0，六种性格、五级亲密度与三种桌面玩具" width="100%" />

<h1>万物桌宠 AnyPet</h1>

<p>
  <strong>简体中文</strong>
  &nbsp;|&nbsp;
  <a href="./README.en.md">English</a>
</p>

<p>
  <a href="https://github.com/JensenHeDev/anypet/releases/latest">
    <img src="https://img.shields.io/github/v/release/JensenHeDev/anypet?style=for-the-badge&color=00c8ff&label=Latest" alt="Latest Release" />
  </a>
  <a href="https://github.com/JensenHeDev/anypet/releases">
    <img src="https://img.shields.io/github/downloads/JensenHeDev/anypet/total?style=for-the-badge&color=ff7b47&label=Downloads" alt="Downloads" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-38bdf8?style=for-the-badge&logo=windows" alt="Windows 10/11" />
  <a href="https://github.com/JensenHeDev/anypet/stargazers">
    <img src="https://img.shields.io/github/stars/JensenHeDev/anypet?style=for-the-badge&color=a78bfa&label=Stars" alt="GitHub Stars" />
  </a>
</p>

<p>
  <strong>上传任意照片，秒变 2.5D 果冻物理桌面宠物</strong><br />
  v1.4.0 · 六种性格 · 五级亲密度 · 弹力球、零食与纸箱 · 多宠连锁碰撞 · 本地抠图与定时提醒
</p>

<p>
  <a href="https://github.com/JensenHeDev/anypet/releases/download/v1.4.0/AnyPet-Setup-1.4.0.exe"><strong>⬇️ 下载 v1.4.0 · Windows x64</strong></a>
  &nbsp;·&nbsp;
  <a href="#全景功能一览"><strong>🖼️ 全景功能宣传图</strong></a>
  &nbsp;·&nbsp;
  <a href="#使用方法"><strong>📖 快速上手</strong></a>
  &nbsp;·&nbsp;
  <a href="#技术说明文档"><strong>🛠️ 技术架构</strong></a>
</p>

</div>

---

## v1.4.0 能玩什么？

右键桌宠选 **弹力球**，它会追上去再把球传回来。点一下球继续，或拖动再松手改变抛球方向。选 **纸箱** 看它躲进去探头，点纸箱就会跳出来。想让它记住自己的口头禅，在 **衣柜 → 性格与档案** 里每行写一句。

<p align="center">
  <img src="./docs/assets/v1.4.0-profile.png" width="57%" alt="橘团子的性格与档案，显示亲密度、互动次数、六种性格和专属台词" />
  <img src="./docs/assets/v1.4.0-play.png" width="36%" alt="桌宠右键菜单中的弹力球、小零食、纸箱与互动开关" />
</p>

[本版更新说明](./docs/releases/v1.4.0.md) · [GitHub Release 与文件校验](https://github.com/JensenHeDev/anypet/releases/tag/v1.4.0)

## 全景功能一览

<div align="center">
  <a href="./docs/assets/anypet-promo-poster.jpg">
    <img src="./docs/assets/anypet-promo-poster.jpg" alt="AnyPet v1.4.0 图解：性格与档案、玩具、造物工坊和快捷操作" width="92%" />
  </a>
  <p><sub>点击放大查看 v1.4.0 的宠物档案、三种玩具和桌面操作。</sub></p>
</div>

---

## ✨ 核心特性

- **性格与成长**　右键桌宠或打开衣柜，进入「性格与档案」。六种性格、短期情绪、五级亲密度和自定义台词均可离线使用。旧档会按原有活泼度分配初始性格，之后可以独立调整。
- **桌面玩具**　在「陪它玩」里选弹力球、小零食或纸箱。每次陪一只桌宠玩，选择新玩具会收起上一件。双击连跳，长按抱抱，用力抛向另一只还能触发连锁碰撞。
- **分享选项**　默认导出桌宠图像、已有姿态、性格和外观。原始照片、专属台词与成长记录分开勾选。分享前请检查桌宠图像本身是否包含私人信息。

- **🖼️ 万物皆可成宠**　拖入照片、点击上传或按 `Ctrl+V` 粘贴截图。AI 抠图在本机运行，首次使用或缓存失效时需联网下载模型。纯色秒抠和画笔精修可离线使用。
- **🎬 AI 多姿态精灵图 & 4 大画风**：一键将照片人物重绘为 **2×2 四动作精灵图（待机 / 行走 / 睡觉 / 互动）** 或单图贴纸，支持 **Q 版贴纸、3D 黏土手办、日漫萌系、16-bit 像素小人**，兼容火山方舟（豆包 Seedream）、阿里云百炼（千问）、Gemini 与 OpenAI 兼容接口。
  - **严格原图锁定**：所有 AI 风格始终基于最初上传的原照片重绘并持久化原照，杜绝风格切换时的二次加工失真。
  - **同会话风格缓存**：同一次编辑中已生成的风格自动缓存，切换对比零额外 API 费用。
- **🍮 2.5D 果冻物理引擎**：24 条带切片变形 + 一维阻尼弹簧系统，拖拽拉伸、抛掷弹跳、落地挤压、呼吸起伏都具备丝滑 Q 弹手感；支持 **全屏自由漫游** 与 **底栏行走** 两种模式。
- **💬 气泡与定时提醒**　支持每日定点、仅工作日和间隔循环。桌面有宠物时，应用每秒检查一次，到点显示优先提醒气泡并请求 Windows 通知。声音和系统通知受设置影响。全部收纳时暂停提醒。
- **👀 点睛成精动态表情**：为静物照片叠加跟随光标/互动目标的动态大眼与腮红，支持开心 `^ ^`、困倦 `u u`、眩晕 `@ @`、生气斜眉、被撞 `> <` 等丰富表情。
- **⚔️ 多宠互动**　两只以上空闲桌宠会跟随、结伴玩耍、同步跳跃，也会贴贴、偷袭或反击。自动互动会跳过睡觉或正在玩玩具的桌宠。右键还可指挥偷袭。
- **⌨️ 办公防打扰与一键收纳**：全局老板键 **`Ctrl+Alt+H`**（及顶栏 / 托盘 / 右键）一键收纳全部桌宠并记忆阵容，忙完一键恢复；另有**专注防误触穿透模式**与**开机自动启动**。
- **📦 宠物分享包 & 自动更新体验**：衣柜支持 `.anypet` 宠物包一键导出与导入分享；内置「使用指南」、**关于与更新中心**（支持**后台自动下载更新**、国内镜像自动回退、进度条与一键静默覆盖升级）、**升级后「What's New」跨版本更新弹窗**与可关闭的 GitHub Star 引导横幅。

---

## 使用方法

### 1. 安装与运行

#### 方式一：直接安装 Windows 安装包（推荐）
[下载 AnyPet-Setup-1.4.0.exe](https://github.com/JensenHeDev/anypet/releases/download/v1.4.0/AnyPet-Setup-1.4.0.exe) 适用于 Windows 10/11 x64。只需运行 `.exe`，无需下载源码或 `.blockmap`。本版未进行 Windows 代码签名，可对照 [Release](https://github.com/JensenHeDev/anypet/releases/tag/v1.4.0) 中的 SHA-256 校验文件。

| 当前版本 | 如何升级 |
|---|---|
| v1.3.1 | 启动约 5 秒后自动检查。「自动下载更新」默认关闭，可点击顶栏版本号 → 检查更新 → 立即下载更新。若已开启，等待后台下载完成后点击通知打开更新面板。两种方式都需点击「立即安装并重启」。 |
| v1.3.0 | 启动后自动检查，也可点击顶栏版本号手动检查，按提示下载并安装。若 GitHub API 报 403 限流，可稍后重试或直接下载上方安装包。 |
| 更早版本，或应用内无法更新 | 在系统托盘退出 AnyPet，再运行上方安装包，选择原安装位置覆盖安装。 |

如需备份，先从托盘退出 AnyPet，再复制 `%APPDATA%\anypet-desktop\anypet-data`。v1.3.1 和 v1.4.0 的 Windows 正式版使用相同的存档目录。其中可能包含原照和 API 配置，请妥善保管。升级后打开衣柜确认宠物，并在顶栏核对版本号。

#### 方式二：源码开发 / 本地构建
Windows 10/11 x64。当前锁文件中的 `@electron/rebuild` 和 `node-abi` 要求 **Node.js 22.12.0 或更高版本**。使用 Node.js 22.23.1 验证过本版构建。

```bash
# 1. 安装依赖（会自动执行 copy:ort 复制本地抠图所需的 ONNX Runtime 资源）
npm ci

# 2. 开发模式运行（Vite 热更新 + Electron）
npm run dev

# 3. 生产构建并启动
npm start

# 4. 打包生成 Windows NSIS 安装包（输出到 release/ 目录）
npm run dist
```

安装依赖后，也可以双击 `启动万物桌宠.bat` 或 `start-anypet.bat`。这两个脚本会复用已有的构建文件。拉取新代码后请先运行 `npm run build`。

### 2. 制作自己的桌宠（造物工坊）
1. 双击系统托盘图标，或右键任意桌宠点击 **✨ 造物工坊** 打开管理与编辑窗口。
2. 拖入照片、点击「上传照片」或按 **`Ctrl+V`** 粘贴截图：
   - 使用 **AI 智能抠图** / **纯色秒抠** 去背景，并用橡皮擦/恢复画笔精修边缘。
   - **转卡通桌宠** 使用你配置的在线服务。生成四姿态精灵图或单图贴纸时，会将原照发送给对应服务商，可能产生 API 费用。
   - 静物照片可开启 **点睛成精小眼睛**，在右侧 2.5D 预览区直接拖动眼睛位置。
3. 点击 **唤醒并投放到桌面！**，新桌宠会从空中 Q 弹空降落地；在「宠物衣柜」中还可将宠物导出为 `.anypet` 分享包发给朋友。

### 3. 桌面互动与快捷操作

| 操作 | 效果 |
| :--- | :--- |
| **双击 / 长按** | 双击连跳，按住约 0.6 秒抱抱。连续戳惹恼它时，摸头或投喂可以和好 |
| **右键 → 性格与档案** | 选择黏人、傲娇、调皮、胆小、慵懒或好奇。查看心情和互动次数，设置最多 10 句专属台词，每句最多 60 字，点击「保存档案」 |
| **右键 → 陪它玩** | 选择弹力球、零食或纸箱，拖动以搬移或抛球。点球再玩，点藏着桌宠的纸箱让它跳出来，右键玩具或舞台获得焦点时按 Esc 收起 |
| **左键点击** | 戳一戳桌宠，触发 Q 弹回弹与俏皮气泡 |
| **左键拖拽 / 抛掷** | 拎起桌宠拖动甩飞，受重力下落并碰撞弹跳 |
| **快速左右摇晃** | 摇晕桌宠，进入 `@ @` 眩晕冒星星状态 |
| **鼠标在头顶来回抚摸** | 触发摸头杀，露出 `^ ^` 表情、冒爱心与撒娇气泡 |
| **右键桌宠** | 调整体型/活泼度、开关眼睛/描边/转向/漫游/自动互动、**⚡ 立刻偷袭其他桌宠**、克隆分身、编辑造型、收回衣柜或一键收纳全部 |
| **全局老板键 `Ctrl+Alt+H`** | 任意界面下一键收纳全部桌宠，再按一次一键恢复刚才的桌面桌宠阵容 |
| **顶栏「提醒」按钮** | 配置日常互动气泡开关、每日定点提醒（吃饭/下班/休息）与间隔循环提醒（喝水/护眼） |
| **系统托盘菜单** | 打开造物工坊、一键收纳/恢复、防误触穿透、开机自启动、使用指南、近期更新日志与检查更新 |

**亲密度**　五级起点为 0、15、35、65、100 点。每天首次互动额外加 3 点，每类互动每 30 秒可得 1 点。离开几天不会扣分，临时分身不积累进度。记录批量写入本机 `anypet-data/progress.json`，正常退出时保存。[查看各级解锁内容和玩具规则](./docs/releases/v1.4.0.md#亲密度与互动开关)

**互动开关**　右键菜单里的「抛掷时撞飞其他桌宠」「主动问候与日常小动作」「桌宠自动打闹/贴贴」是三个独立的全局开关。性格、活泼度和台词则按宠物设置。防误触或一键收纳会收起玩具。

### 4. 命令行快捷导入（可选）
在安装目录打开 PowerShell，替换示例中的图片路径。省略 `--auto-deploy` 可先在工坊编辑。
```powershell
& ".\万物桌宠 AnyPet.exe" --import="C:\path\to\photo.png" --name="小橘" --auto-deploy
```

### 5. 发布 Windows 正式版
仓库使用手动发版。同步包版本、锁文件、内置更新日志、中英文说明和截图。在 `docs/assets/` 放入 `v<版本>-profile.png` 与 `v<版本>-play.png`，依次运行 `npm run icon:gen` 和 `npx --no-install electron scripts/render-docs.cjs`，按包版本重新生成两张头图和两张海报。

测试通过后运行 `npm run dist`。为同一提交建立版本标签和 GitHub Release 草稿，上传 `AnyPet-Setup-<版本>.exe`、对应的 `.exe.blockmap` 和 `SHA256SUMS.txt`。核对文件后将正式版标为 Latest，再验证旧版客户端能从 `releases/latest` 识别并下载安装包。仅推送代码或标签不会发布更新。

---

## 回归测试

- `npm test` 验证性格、成长、导出选项、玩具及碰撞逻辑。
- `npm run test:desktop` 构建后在隔离的 Electron 离屏窗口测试工坊和桌面互动，使用临时存档，不会操作当前桌宠。

## 技术说明文档

### 整体架构

应用基于 **Electron + React 18 + TypeScript + Vite** 构建，采用双窗口渲染架构与单实例守护：

```text
anypet/
├── docs/assets/                  # 双语头图、功能海报、实机截图和原始插画
├── docs/releases/                # 中英文版本说明与升级指南
├── electron/                     # Electron 主进程与原生能力
│   ├── main.ts                   # 透明置顶 Stage 窗口、Studio 窗口、系统托盘、全局老板键、开机自启、IPC
│   ├── preload.ts                # contextBridge 安全暴露 window.anypet API
│   ├── petStore.ts               # 存档迁移、state.json、progress.json、精灵/姿态/原照独立文件
│   ├── cartoonService.ts         # 多厂商 AI 卡通化服务（Volcengine / DashScope / Gemini / OpenAI 兼容）
│   ├── updateService.ts          # 零依赖 GitHub Releases 检查更新、流式进度下载、镜像加速与一键覆盖安装
│   └── starterPets.ts            # 内置默认桌宠数据
├── src/
│   ├── shared/
│   │   ├── types.ts              # 跨进程共享类型（PetProfile / GlobalSettings / UpdateStatePayload / AnyPetBridge）
│   │   ├── companion.ts          # 性格、亲密度、成长记录和分享字段
│   │   └── changelog.ts          # 内置结构化版本更新日志与跨版本 semver 聚合工具
│   ├── stage/                    # 桌面透明舞台（纯 Canvas 2D 引擎 + 对话气泡层）
│   │   ├── StageApp.tsx          # 舞台主循环、鼠标穿透检测、脏矩形重绘、气泡追踪、1秒精准定时提醒、右键菜单
│   │   ├── JellyRenderer.ts      # 24 条带 2.5D 果冻切片渲染器、贴纸描边缓存、多姿态切换、动态眼睛表情
│   │   ├── PetEntity.ts          # 桌宠状态机、一维弹簧物理（Spring1D）、重力/碰撞/拖拽/摸头检测
│   │   ├── PetInteractionManager.ts # 多宠调度（跟随、一起玩、同步跳、偷袭、贴贴和惊吓）
│   │   ├── Companion.ts          # 短期情绪、手势记忆、情景台词和主动行为
│   │   ├── ToyManager.ts         # 玩具交互与追逐逻辑，drawToy.ts 负责绘制
│   │   ├── ThrowCollisions.ts    # 主动抛掷和连锁碰撞
│   │   ├── ParticleSystem.ts     # 轻量粒子系统（爱心、睡眠 Zzz、尘土、撞击 💥/💢/❗）
│   │   └── soundEffects.ts       # Web Audio API 零素材合成音效引擎（含轻柔提醒提示音）
│   └── studio/                   # 造物工坊与衣柜管理 UI
│       ├── StudioApp.tsx         # 顶栏快捷控制、宠物衣柜管理、.anypet 宠物包导入导出、升级弹窗触发
│       ├── CompanionDialog.tsx   # 宠物档案与分享选项
│       ├── CutoutEditor.tsx      # 不可变原图锁定、画笔精修、AI 4 姿态切分与同会话风格缓存
│       ├── RemindersModal.tsx    # 趣味气泡与自定义每日定点/间隔提醒配置弹窗
│       ├── UpdateModal.tsx       # 关于与检查更新面板（自动下载开关、快捷入口、下载进度条与镜像加速）
│       ├── WhatsNewModal.tsx     # 升级后自动弹出的跨版本「What's New」更新日志弹窗
│       ├── StarBanner.tsx        # 共享关闭状态的可永久关闭 GitHub Star 引导横幅
│       ├── GuideModal.tsx        # 内置卡片式使用指南弹窗
│       ├── bgRemoval.ts          # 首次联网下载模型，之后在本机执行 AI 抠图
│       ├── spriteSheetUtils.ts   # 2×2 多姿态精灵图智能切分与脚底对齐归一化
│       └── imageUtils.ts         # 图像裁剪、尺寸归一化与透明边自动裁切
├── tests/                        # 行为测试与 Electron 离屏界面测试
└── scripts/                      # 构建、开发与双语图片生成脚本（render-docs.cjs）
```

### 关键技术实现

1. **2.5D 果冻物理与条带形变（`JellyRenderer` + `PetEntity`）**
   - 每个桌宠拥有 3 个独立的一维阻尼弹簧（`Spring1D`）：`scaleYSpring`（纵向挤压拉伸，按体积守恒计算 `scaleX = 1 / sqrt(scaleY)`）、`bendXSpring`（顶部水平惯性弯折）、`tiltSpring`（整体倾角）。
   - 渲染时将缓存好的精灵图沿垂直方向切分为 **24 条水平切片（`SLICES = 24`）**，按高度权重施加二次弯曲偏移与呼吸波幅，并保留 `0.65px` 重叠避免亚像素接缝。
   - 点击命中检测直接采样精灵图离屏 Canvas 的 Alpha 通道（反向映射形变后的局部坐标），实现精准的像素级穿透与点选。

2. **多桌宠互动状态机与对话气泡（`PetInteractionManager` + `StageApp`）**
   - 独立于单宠状态机，在空闲或漫步的桌宠中撮合互动，跳过睡眠和正在玩玩具的桌宠，用户拖拽始终拥有最高优先级。
   - 气泡采用 DOM 覆盖层 + RAF `translate3d` 直接追踪定位，零额外 React 重渲染；提醒调度以 1 秒精度常驻透明舞台进程（保存设置立即生效、提醒气泡不被普通互动覆盖），同步弹出 Windows 原生系统通知，一键收纳状态下自动静音防打扰。

3. **透明舞台性能优化**
   - **鼠标智能穿透**：通过 `stageWin.setIgnoreMouseEvents(ignore, { forward: true })` 与 `hitTestTopPet` 联动，仅在光标悬停于桌宠不透明像素、玩具、气泡或菜单时捕获鼠标事件。
   - **局部重绘**　用 `prevDirtyRects` 和 `nextDirtyRects` 记录桌宠、玩具和粒子覆盖的区域，通常只清除上一帧的这些区域。舞台尺寸变化等情况会触发全屏清除。
   - **自适应帧率**　设备像素比上限为 `1.5`。待机或睡眠时目标上限为 `20 FPS`，拖动、运动、玩具活动、粒子或气泡出现时为 `45 FPS`。

4. **本地 AI 抠图、原图持久化与零依赖更新**
   - 抠图依赖 `@imgly/background-removal` 与 `onnxruntime-web`。`scripts/copy-ort.mjs` 将 WASM 运行时复制到 `public/ort/`，通过 `app://` 在本机加载。模型权重在首次使用时另行下载。
   - 桌宠元信息、多姿态精灵图与原始上传照片分离存储于系统 `userData/anypet-data/` 目录（`state.json`、`progress.json` 和 `pets/<id>*.png|jpg|svg`），避免超大 Base64 JSON 阻塞启动与写入。
   - 更新服务从 GitHub Releases 检查新版本。启用后台下载后，直连失败时会尝试镜像。用户确认后，NSIS 执行覆盖安装。工坊根据 `lastSeenVersion` 和内置的 `changelog.ts` 显示跨版本更新内容。

---

## 📄 版权与使用声明

**保留所有权利（All Rights Reserved）· 仅限个人非商用**，详见 [LICENSE](./LICENSE)：

- ✅ **允许**：个人免费下载、安装、日常使用与学习研究。
- ❌ **禁止**：未经作者书面授权，禁止用于任何商业用途（含售卖、付费打包、二次分发、集成至商业软件或去除原作者信息）。
- ⚠️ **免责**：本软件按「现状」提供，使用产生的风险由使用者自行承担。
