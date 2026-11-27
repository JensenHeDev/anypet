# 万物桌宠 AnyPet

> 上传任意照片，秒变 **2.5D 果冻物理桌面宠物** — 支持本地 AI 抠图、多风格 AI 卡通化、点睛成精动态表情，以及多桌宠互相偷袭打闹与贴贴互动。

---

## ✨ 核心特性

- **🖼️ 万物皆可成宠**：上传任意人物、宠物、手办或表情包照片，内置本地 ONNX/WASM AI 抠图 + 画笔/橡皮擦精修，一键生成贴纸桌宠。
- **🎨 AI 卡通化重绘**：支持本地漫画滤镜与云端 AI 卡通化（Q 版贴纸、3D 黏土盲盒、日系萌系二次元、复古像素风），兼容火山引擎、阿里云百炼、Gemini 与 OpenAI 兼容接口。
- **🍮 2.5D 果冻物理引擎**：24 条带切片变形 + 一维阻尼弹簧系统，拖拽拉伸、甩动摇晃、抛掷弹跳、落地挤压、呼吸起伏都具备丝滑 Q 弹手感。
- **👀 点睛成精动态表情**：可为桌宠叠加跟随鼠标/互动目标的动态大眼与腮红，支持开心 `^ ^`、困倦 `u u`、眩晕 `@ @`、生气斜眉、被撞 `> <` 等多种表情。
- **⚔️ 多桌宠互动系统**：当桌面存在 ≥ 2 只桌宠时，它们会自动上演**蓄力偷袭撞击（含反击）**、**互相贴贴蹭蹭**、**恶作剧吓一跳**等戏码，也支持右键随时指挥偷袭。
- **🪶 轻量低耗透明舞台**：全屏透明穿透窗口 + 脏矩形局部重绘 + 动态帧率降频（待机 20 FPS / 互动 45 FPS），日常常驻几乎零负担。

---

## 📖 使用方法

### 1. 安装与运行

#### 方式一：直接安装 Windows 安装包（推荐）
1. 运行打包生成的 `release/万物桌宠 AnyPet-Setup-1.0.0.exe` 完成安装。
2. 启动后即可在桌面看到默认桌宠，系统托盘会出现 AnyPet 图标。

#### 方式二：源码开发 / 本地构建
环境要求：**Node.js >= 18**、Windows 10/11。

```bash
# 1. 安装依赖（会自动执行 copy:ort 复制本地抠图所需的 ONNX Runtime 资源）
npm install

# 2. 开发模式运行（Vite 热更新 + Electron）
npm run dev

# 3. 生产构建并启动
npm start

# 4. 打包生成 Windows NSIS 安装包（输出到 release/ 目录）
npm run dist
```

### 2. 制作自己的桌宠（造物工坊）
1. 双击系统托盘图标，或右键任意桌宠点击 **✨ 造物工坊** 打开管理与编辑窗口。
2. 上传图片后：
   - 使用 **AI 智能抠图** 自动去背景，并用画笔/橡皮擦微调边缘。
   - 可选使用 **本地漫画滤镜** 或配置 API Key 进行 **AI 卡通化重绘**。
   - 调整 **点睛成精小眼睛** 的位置、间距、大小与样式（萌系 / 豆豆眼 / 眯眯眼），以及白色贴纸描边、体型缩放、活泼度。
3. 点击保存并部署到桌面，新桌宠会从空中 Q 弹空降落地。

### 3. 桌面单宠与多宠互动操作

| 操作 | 效果 |
| :--- | :--- |
| **左键点击** | 戳一戳桌宠，触发 Q 弹跳起与气泡特效 |
| **左键拖拽 / 抛掷** | 拎起桌宠拖动，松手后受重力下落并弹跳 |
| **快速左右摇晃** | 摇晕桌宠，进入 `@ @` 眩晕冒星星状态 |
| **鼠标在头顶来回抚摸** | 触发摸头杀，露出 `^ ^` 表情并冒出爱心与呼噜音效 |
| **右键桌宠** | 打开快捷菜单：调整缩放/活泼度、开关眼睛/描边/转向/自动互动、**⚡ 立刻偷袭其他桌宠**、克隆分身、编辑造型、收回衣柜 |
| **多宠自动打闹/贴贴** | 桌面有 ≥ 2 只桌宠时自动触发：蓄力冲刺撞飞（概率反击）、互相贴贴冒爱心、偷偷吓醒睡觉的桌宠 |
| **系统托盘菜单** | 打开造物工坊、召唤全部桌宠居中、开启**专注防误触模式（半透明穿透）**、开关音效与自动互动 |

### 4. 命令行快捷导入（可选）
支持通过启动参数直接将本地图片导入造物工坊甚至自动部署：
```bash
"万物桌宠 AnyPet.exe" --import="C:\path\to\photo.png" --name="小橘" --auto-deploy
```

---

## 🛠️ 技术说明文档

### 整体架构

应用基于 **Electron + React 18 + TypeScript + Vite** 构建，采用双窗口渲染架构与单实例守护：

```text
anypet/
├── electron/                     # Electron 主进程与原生能力
│   ├── main.ts                   # 透明置顶 Stage 窗口、Studio 窗口、系统托盘、IPC、app:// 自定义协议
│   ├── preload.ts                # contextBridge 安全暴露 window.anypet API
│   ├── petStore.ts               # 状态持久化（userData/anypet-data/state.json + 独立图片文件）
│   ├── cartoonService.ts         # 多厂商 AI 卡通化服务（Volcengine / DashScope / Gemini / OpenAI 兼容）
│   └── starterPets.ts            # 内置默认桌宠数据
├── src/
│   ├── shared/types.ts           # 跨进程共享类型定义（PetProfile / GlobalSettings / AnyPetBridge）
│   ├── stage/                    # 桌面透明舞台（纯 Canvas 2D 引擎）
│   │   ├── StageApp.tsx          # 舞台主循环、鼠标穿透命中检测、脏矩形重绘、右键菜单
│   │   ├── JellyRenderer.ts      # 24 条带 2.5D 果冻切片渲染器、贴纸描边缓存、动态眼睛表情渲染
│   │   ├── PetEntity.ts          # 桌宠状态机、一维弹簧物理（Spring1D）、重力/碰撞/拖拽/摸头检测
│   │   ├── PetInteractionManager.ts # 多桌宠互动调度器（偷袭冲刺、击飞反击、贴贴、吓一跳）
│   │   ├── ParticleSystem.ts     # 轻量粒子系统（爱心、睡眠 Zzz、尘土、撞击 💥/💢/❗）
│   │   └── soundEffects.ts       # Web Audio API 零素材合成音效引擎
│   └── studio/                   # 造物工坊（抠图与编辑 UI）
│       ├── StudioApp.tsx         # 桌宠衣柜管理、参数配置、AI 卡通化面板
│       ├── CutoutEditor.tsx      # 画笔/橡皮擦交互式抠图精修
│       ├── bgRemoval.ts          # 基于 @imgly/background-removal + onnxruntime-web 的本地离线抠图
│       ├── cartoonFilter.ts      # 本地 Canvas 像素级漫画滤镜
│       └── imageUtils.ts         # 图像裁剪、尺寸归一化与透明边自动裁切
└── scripts/                      # 构建辅助脚本（copy-ort / generate-icon / write-electron-pkg / dev）
```

### 关键技术实现

1. **2.5D 果冻物理与条带形变（`JellyRenderer` + `PetEntity`）**
   - 每个桌宠拥有 3 个独立的一维阻尼弹簧（`Spring1D`）：`scaleYSpring`（纵向挤压拉伸，按体积守恒计算 `scaleX = 1 / sqrt(scaleY)`）、`bendXSpring`（顶部水平惯性弯折）、`tiltSpring`（整体倾角）。
   - 渲染时将缓存好的精灵图沿垂直方向切分为 **24 条水平切片（`SLICES = 24`）**，按高度权重 `u` 施加二次弯曲偏移与呼吸波幅，并保留 `0.65px` 重叠避免亚像素接缝。
   - 点击命中检测直接采样精灵图离屏 Canvas 的 Alpha 通道（反向映射形变后的局部坐标），实现精准的像素级穿透与点选。

2. **多桌宠互动状态机（`PetInteractionManager`）**
   - 独立于单宠状态机，周期性在空闲/漫步/睡眠状态的桌宠中撮合互动，并支持用户随时拖拽打断（用户操作始终拥有最高优先级）。
   - **偷袭攻击链路**：`approach`（小跑接近）→ `attack_windup`（压低蓄力 + 发抖 + `💢` + 斜眉眼）→ `attack_dash`（高速前倾冲刺 + 扬尘）→ 碰撞判定 → 目标进入 `knocked`（弹道抛飞、墙壁反弹、`> <` 表情、`💥` 粒子 + 撞击音效、落地概率 `dizzy`），攻击者后跳缓冲，并有概率为受害者排入一次延迟反击。

3. **透明舞台性能优化**
   - **鼠标智能穿透**：通过 `stageWin.setIgnoreMouseEvents(ignore, { forward: true })` 与 `hitTestTopPet` 联动，仅在光标悬停于桌宠不透明像素或菜单打开时捕获鼠标事件。
   - **脏矩形局部清除**：维护上一帧所有桌宠包围盒与粒子区域的 `dirtyRects`，每帧仅 `clearRect` 脏区域，避免 2K/4K 透明画布全屏重绘开销。
   - **自适应帧率 + DPR 上限**：DPR 上限锁定 `1.5`；所有桌宠处于待机/睡眠且无粒子时自动降频至 `20 FPS`，互动/运动时拉升至 `45 FPS`。

4. **本地 AI 抠图与数据持久化**
   - 抠图依赖 `@imgly/background-removal` 与 `onnxruntime-web`，通过 `scripts/copy-ort.mjs` 将 WASM 资源内置到 `public/ort/` 并经由自定义 `app://` 协议本地加载，离线可用。
   - 桌宠元信息与图片分离存储于系统 `userData/anypet-data/` 目录（`state.json` + `pets/<id>.png|svg`），避免超大 Base64 JSON 阻塞启动与写入。

5. **Web Audio 合成音效（`SoundEffects`）**
   - 全部音效（拎起、弹跳、戳一戳、呼噜、空降、冲刺、撞击 Bonk）均由 Web Audio API 振荡器与包络实时合成，无需外部音频资源文件。

---

## 📄 License

MIT
