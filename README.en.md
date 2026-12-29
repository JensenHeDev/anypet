<div align="center">

<img src="./docs/assets/anypet-social-preview-en.png" alt="AnyPet — 2.5D Jelly-Physics Desktop Pets" width="100%" />

<h1>AnyPet (万物桌宠)</h1>

<p>
  <a href="./README.md">简体中文</a>
  &nbsp;|&nbsp;
  <strong>English</strong>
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
  <strong>Turn any photo into a 2.5D jelly-physics desktop pet in seconds</strong><br />
  v1.4.0 · Six personalities · Five bond levels · Three toys · Chain collisions · Local cutout and reminders
</p>

<p>
  <a href="https://github.com/JensenHeDev/anypet/releases/download/v1.4.0/AnyPet-Setup-1.4.0.exe"><strong>⬇️ Download v1.4.0 for Windows x64</strong></a>
  &nbsp;·&nbsp;
  <a href="#-full-feature-overview"><strong>🖼️ Full Feature Poster</strong></a>
  &nbsp;·&nbsp;
  <a href="#-getting-started"><strong>📖 Getting Started</strong></a>
  &nbsp;·&nbsp;
  <a href="#-architecture"><strong>🛠️ Architecture</strong></a>
</p>

</div>

---

## Play with your pet in v1.4.0

Right-click your pet and choose **弹力球** to play fetch. Click the returned ball to throw it again or drag and release to aim. Choose **纸箱** to watch your pet hide, then click the box to coax it out. In **衣柜 → 性格与档案**, give your pet a personality and enter one catchphrase per line.

<p align="center">
  <img src="./docs/assets/v1.4.0-profile.png" width="57%" alt="Pet profile showing the bond meter, interaction counts, six personalities and custom dialogue" />
  <img src="./docs/assets/v1.4.0-play.png" width="36%" alt="Right-click menu with the ball, snack, box and interaction settings" />
</p>

[Release notes](./docs/releases/v1.4.0.md#english) · [GitHub Release and checksums](https://github.com/JensenHeDev/anypet/releases/tag/v1.4.0)

## 🖼️ Full Feature Overview

<div align="center">
  <a href="./docs/assets/anypet-promo-poster-en.jpg">
    <img src="./docs/assets/anypet-promo-poster-en.jpg" alt="AnyPet Full Feature Overview Poster" width="92%" />
  </a>
  <p><sub>Open the original poster for the core features and architecture. See the screenshots above for v1.4.0.</sub></p>
</div>

---

## ✨ Core Features

- **Personalities and bonding.** Right-click a pet or visit the wardrobe to open 性格与档案. Choose a personality, add up to ten custom lines and follow five levels of bonding. Progress stays on the device and never decays. Temporary clones earn no points.
- **Desktop toys.** Choose a ball, snack or cardboard box under 陪它玩. Drag a toy to move it, click the ball to throw it again, or right-click the toy to put it away. Only one toy is active at a time. Double-click a pet to hop twice, hold for a hug, or toss it toward another pet for chain collisions.
- **Sharing controls.** The displayed image, poses, personality and appearance travel with the pet. The original photo, custom lines and progress are opt-in. Check the visible image itself for private information before sharing.

- **🖼️ Local cutout** — Drop a photo, upload a file or paste a screenshot with `Ctrl+V`. AI background removal runs on your device and downloads the model on first use or after a cache reset. Solid-color removal and the eraser and restore brushes work offline.
- **🎬 AI 4-Pose Sprite Sheets & 4 Art Styles**: One-click redraw into a **2×2 four-pose sprite sheet (Idle / Walk / Sleep / Happy)** or single die-cut sticker across **Chibi Sticker, 3D Clay Toy, Moe Anime, and 16-bit Pixel Sprite**. Supports **Gemini, OpenAI-compatible, Volcengine (Doubao Seedream), and DashScope (Qwen)**.
  - **Source photo** — Each redraw sends the original photo to the provider you configure. The provider may charge for generation.
  - **Zero-Cost Session Cache**: Switching back to previously generated styles in the same session is instant and incurs $0 extra API cost.
- **🍮 2.5D Jelly Physics Engine**: 24 horizontal slice warps + three 1D damped springs deliver tactile stretch, fling, bounce, squash, and breathing animations. Supports both **Full-Screen Free Roam** and **Taskbar Walk** modes.
- **💬 Speech Bubbles & 1s Precision Reminders**: Pets pop playful bubbles when patted, poked, tossed, or dueling. Configure **daily fixed reminders** (lunch / clock-out / bedtime, with weekday-only toggle) and **interval reminders** (hydrate / stretch) with **1-second scheduling**, instant save-apply, **native Windows notifications**, bubble overwrite protection, and reliable chimes.
- **👀 Living Eyes & Micro-Expressions**: Bring inanimate objects (mugs, plushies, figurines) to life with cursor-tracking animated eyes and rosy cheeks — happy `^ ^`, sleepy `u u`, dizzy `@ @`, angry brows, and bonked `> <`, paired with lightweight particles and zero-asset Web Audio synth SFX.
- **⚔️ Multi-Pet Interactive Theater**: With 2+ pets on screen, they autonomously trigger **charge-up ambushes (with counter-knockback)**, **cuddles**, and **playful pranks** — or right-click to command an ambush or clone duplicates on demand.
- **⌨️ Focus Safe & Global Boss Key**: Press **`Ctrl+Alt+H`** anywhere to instantly stow all pets (remembering your exact lineup) and press again to restore. Includes **click-through focus lock** and **launch on Windows startup**.
- **📦 Sharing and updates** — Import and export `.anypet` files from the wardrobe. The update panel supports optional background downloads and in-place installation after confirmation. Open Studio after upgrading to see **What's New**.

---

## 📖 Getting Started

### 1. Installation

#### Option A: Windows Installer (Recommended)
[Download AnyPet-Setup-1.4.0.exe](https://github.com/JensenHeDev/anypet/releases/download/v1.4.0/AnyPet-Setup-1.4.0.exe) for Windows 10/11 x64. Only the installer is needed. This build is unsigned. Compare its SHA-256 digest with the [published checksums](https://github.com/JensenHeDev/anypet/releases/tag/v1.4.0).

| Current version | Upgrade steps |
|---|---|
| v1.3.1 | The app checks about five seconds after startup. Background downloads (自动下载更新) are off by default. Click the version number, then 检查更新 and 立即下载更新, or open the notification if background downloads are enabled. Choose 立即安装并重启 to confirm either way. |
| v1.3.0 | The app checks at startup. Open the version panel to download and install the update. |
| Earlier releases or failed checks | Exit AnyPet from the tray and run the installer above in the existing installation location. |

To make a backup, exit AnyPet from the tray and copy `%APPDATA%\anypet-desktop\anypet-data`. The Windows releases of v1.3.1 and v1.4.0 use this same folder. Keep it private as it may contain original photos and API settings. After restarting, check the version number and wardrobe.

#### Option B: Build from Source
Requirements: **Node.js >= 18**, Windows 10/11.

```bash
# 1. Install dependencies (automatically runs copy:ort for local ONNX Runtime WASM assets)
npm install

# 2. Run in development mode (Vite HMR + Electron)
npm run dev

# 3. Build and launch
npm start

# 4. Build Windows NSIS installer (outputs to release/)
npm run dist
```

### 2. Desktop Interactions & Shortcuts

| Action | Effect |
| :--- | :--- |
| **Double-click / hold** | Hop twice or hold for 0.6 seconds for a hug. A head pat or snack can calm an annoyed pet. |
| **Right-click a toy / Esc** | Put the toy away. Esc works while the stage has focus. Stowing or enabling click-through also clears the toy. |
| **Throw into a group** | A deliberate throw can trigger a chain reaction. Toggle collisions independently in the pet menu. |
| **Left-click** | Poke the pet for a squishy bounce & playful speech bubble |
| **Drag & fling** | Pick up and toss with gravity, bounces & squash landings |
| **Fast horizontal shake** | Make the pet dizzy (`@ @` eyes + spinning stars) |
| **Rub across the head** | Head-pat mode (`^ ^` eyes, floating hearts & happy bubble) |
| **Right-click pet** | Tune scale/liveliness, toggle eyes/outline/roam/interactions, **⚡ Ambush now**, clone, edit, stow |
| **Global Boss Key `Ctrl+Alt+H`** | Instantly stow all pets from any app; press again to restore your exact lineup |
| **Top-bar Reminders** | Configure playful bubbles, daily fixed reminders & interval loop reminders |
| **System Tray Menu** | Open Studio, stow/restore, click-through lock, auto-launch, guide, changelog & updates |

The first interaction of the day earns three extra points. Each activity can earn one point every 30 seconds. The five bond levels start at 0, 15, 35, 65 and 100 points. Progress never decays.

### 3. CLI Quick Import (Optional)
```bash
"万物桌宠 AnyPet.exe" --import="C:\path\to\photo.png" --name="Mochi" --auto-deploy
```

---

## Tests and releases

Run `npm test` for behavior and physics tests and `npm run test:desktop` for isolated offscreen Electron checks. To publish, build with `npm run dist`, tag the tested commit and create a draft GitHub Release. Attach `AnyPet-Setup-<version>.exe`, its `.exe.blockmap` and `SHA256SUMS.txt`. Publish as **Latest** after checking the assets. Verify discovery and download from an older client. Pushing a tag alone does not publish a release.

## 🛠️ Architecture

Built with **Electron 33 + React 18 + TypeScript + Vite** using a dual-window transparent stage architecture:

- **Companions and toys.** `Companion.ts` handles mood, gestures and dialogue. `ToyManager.ts` handles fetch, snacks and hide-and-seek. `ThrowCollisions.ts` tracks deliberate throws and chain reactions. `CompanionDialog.tsx` displays profiles and sharing choices.
- **2.5D Jelly Deformation (`JellyRenderer` + `PetEntity`)**: Three independent `Spring1D` damped springs (`scaleYSpring` with volume-preserving `scaleX = 1 / sqrt(scaleY)`, `bendXSpring`, `tiltSpring`) rendered across **24 horizontal slices** with alpha-channel inverse hit-testing.
- **Transparent Stage Optimization**: Pixel-accurate `setIgnoreMouseEvents(ignore, { forward: true })` click-through, per-frame `dirtyRects` local clearing, capped `1.5` DPR, and adaptive `20–45 FPS` throttling.
- **Local AI and storage** — AnyPet loads the bundled ONNX Runtime WASM via `app://` and downloads model weights on first use. Pet metadata, multi-pose sprites and original photos are stored separately under `userData/anypet-data/`. The app batches bond and activity updates into `progress.json`.

---

## 📄 License & Usage

**All Rights Reserved · Personal Non-Commercial Use Only** — see [LICENSE](./LICENSE):

- ✅ **Permitted**: Free personal download, installation, daily use, and study.
- ❌ **Prohibited**: Any commercial use, paid bundling, redistribution, commercial integration, or removal of attribution without prior written permission.
- ⚠️ **Disclaimer**: Provided "AS IS" without warranty of any kind.
