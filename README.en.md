<div align="center">

<img src="./docs/assets/anypet-social-preview-en.png" alt="AnyPet source build for Windows with English and Simplified Chinese controls" width="100%" />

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
  English and Simplified Chinese · Pomodoro timer · Local cutout · Batch controls
</p>

<p>
  <a href="./docs/releases/v1.8.1.md#english"><strong>v1.8.1 · Windows x64 · Release notes</strong></a>
  &nbsp;·&nbsp;
  <a href="#full-feature-overview"><strong>🖼️ Full Feature Poster</strong></a>
  &nbsp;·&nbsp;
  <a href="#getting-started"><strong>📖 Getting Started</strong></a>
  &nbsp;·&nbsp;
  <a href="#architecture"><strong>🛠️ Architecture</strong></a>
</p>

</div>

---

## Switch languages in Studio

Select the globe icon in the Studio toolbar and choose **Settings → Language → English** or **简体中文**. Studio, the desktop stage and the tray switch immediately. New notifications follow the same setting. Your choice is saved on this computer.

A new wardrobe uses English on English-language systems and Simplified Chinese elsewhere. Existing wardrobes without a saved preference keep Chinese. Pet names, custom lines, saved reminders and draft names stay exactly as you wrote them. A new reminder template starts in the current language.

These instructions describe the current source build. The [published v1.8.1 installer](./docs/releases/v1.8.1.md#english) predates the language switch. Follow [Build from Source](#option-b-build-from-source) to try it.

## Focus and take breaks with your pets in v1.8.1

If you use v1.8.0, click the version in Studio to check for updates. Enabled and customized reminders carry over. [Read the release notes](./docs/releases/v1.8.1.md#english)

- Open **Wardrobe → Batch manage** to bring out several pets, put them away with their clones, or recall just the clones. A selection is saved in one operation.
- In **Reminders → Add from template**, pick lunch, leaving work, bedtime or a water break. You can also create your own daily or interval reminder. Choose a main pet for each reminder and click **Save reminder settings** to apply your changes. If that pet is away, another pet takes over. Simultaneous reminders are combined, with automatic delivery for mixed recipients.
- In **Reminders → Pomodoro**, the default is four 25-minute focus rounds with 5-minute breaks in between. Close Studio to keep the timer running. Stop it from the tray or quit the app to end it. Sleep counts toward elapsed time.
- Locking the screen suspends drawing and suppresses pet notifications. The stage draws less frequently on battery power.

## Play catch with two pets

Put two pets on the desktop and wait for both to be idle. Right-click one, choose **Two-pet catch** and pick a partner. Clones sit this one out. A round counts when the first pet catches the return pass. Click the ball or drag either pet to stop. Only one toy can be active, so right-click any existing toy to put it away first.

**The pair celebrates once, after round three.** Renaming a pet or switching who starts keeps the same total. Only the starter gets a catch. The local tally survives turning off or clearing seven-day memories. Deleting either pet clears the pair’s tally.

Open **Wardrobe → Import pet pack (.anypet)** to preview a friend's `.anypet` file. Confirm to add just the name and appearance to your wardrobe, or choose extras such as dialogue, the original photo or immediate desktop placement.

## Change just the sleeping pose

Open **Wardrobe → Edit** for a pet with four poses. Select the **Sleep** thumbnail on the left, then **Replace this pose**. Drop in a static PNG with transparency. Compare the two images and choose **Confirm replacement**. The **Preview** buttons on the right control the preview. Your original photo and the idle, walking and happy poses stay intact.

**Line up the feet.** Open **Pose alignment**, enable **Overlay Idle pose** and select **Align to idle baseline**. If the top gets clipped, reduce the size first. Confirm and preview a few actions. Guides and overlays stay out of the finished image.

**Pick up where you left off.** Choose **Save draft** before leaving. Reopen it via **Drafts → Resume** to restore the crop, eyes and foot alignment. Each draft can use up to 48 MiB. Check its size, update it, save a copy or delete it separately. Only **Save changes and sync to desktop** changes the existing pet. Drafts may contain private photos and survive pet deletion and wardrobe recovery.

All these steps work offline. AI cutout shows separate runtime and model statuses. Once the model is cached, you can use it offline too. If a download stops, keep brushing or use **Solid-color cutout** on the source photo. Online redraw shows the recipient and image before sending one request per confirmation.

### Choose where your pets stay

**Keep pets on a second monitor.** Select **Pin to a display** in the tray. When you disconnect the monitor, all pets move to the primary display until the same monitor returns. To find the group, move the pointer to your preferred screen and select **Recall to current display** in the tray. This unpins the group and lines everyone up together.

**Give them room to play.** Right-click a pet and choose **Play area → Draw area**, or choose **Play area → Draw a custom area…** from the tray. Drag or click two opposite corners, then select **Apply area**. The full work area and a strip along the bottom are also available. Choose roaming or walking separately. Walkers follow the lower edge of your chosen area.

**Work quietly.** Right-click a pet and choose **Focus with me** for 25, 50 or a custom 1–480 whole minutes. Pets rest in the lower right corner and clicks pass through. Reminders stay on unless you check **Mute this session**, which also silences the end alert. End early from the tray. Stowing the group keeps the timer running. Overdue interval and focus alerts are skipped when pets return.

### Pick up yesterday’s game

Open **Wardrobe → Personality & profile → Shared memories** and enable **Record recent activity**. Catch three balls today and tomorrow the profile will show all three catches under yesterday. Select **Show last seven days** for details or pick a toy under **Play again**. Completed games still count at maximum bond. Missed catches, cancelled games and placing a toy alone add nothing.

To let your pet ask to play, also enable **Invite me to play**. After at least 90 seconds of uptime, an idle pet may mention a toy it played with yesterday. **All pets share one invitation per local day.** Choose **Maybe later** or wait eight seconds and it will stay quiet for the day. Both options start off. Turning off recording also disables invitations. Press **Ctrl+Alt+H** to put all pets away or bring them back.

Right-click your pet and choose **Bouncy ball** to play fetch. Click the returned ball to throw it again or drag and release to aim. Choose **Cardboard box** to watch your pet hide, then click the box to coax it out. In **Wardrobe → Personality & profile**, give your pet a personality and enter one catchphrase per line.

<p align="center">
  <img src="./docs/assets/v1.8.1-profile-en.png" width="57%" alt="Full-bond pet profile showing today's first box game and yesterday's three catches" />
  <img src="./docs/assets/v1.8.1-play-en.png" width="36%" alt="Right-click menu with the ball, snack, box and interaction settings" />
</p>

See the same screens in Simplified Chinese — [pet profile](./docs/assets/v1.8.1-profile.png) and [play menu](./docs/assets/v1.8.1-play.png).

[Release notes](./docs/releases/v1.8.1.md#english) · [Latest published version and checksums](https://github.com/JensenHeDev/anypet/releases/latest)

## Full Feature Overview

<div align="center">
  <a href="./docs/assets/anypet-promo-poster-en.jpg">
    <img src="./docs/assets/anypet-promo-poster-en.jpg" alt="AnyPet v1.8.1 guide to profiles, toys, Studio and desktop shortcuts" width="92%" />
  </a>
  <p><sub>Open the full-size v1.8.1 poster for pet profiles, toys and desktop shortcuts.</sub></p>
</div>

---

## ✨ Core Features

- **Personalities and bonding.** Open Personality & profile from the pet menu or wardrobe. Choose clingy, proud, playful, timid, lazy or curious. Enter up to 10 lines of 60 characters each, then choose Save profile to save. Existing pets start with a personality based on their activity setting. Progress stays on the device and never decays. Temporary clones earn no points.
- **Desktop toys.** Choose a ball, snack or cardboard box under Play. Drag a toy to move it, click the ball to throw it again, or right-click the toy to put it away. Only one toy is active at a time. Double-click a pet to hop twice, hold for a hug, or toss it toward another pet for chain collisions.
- **Sharing controls.** The displayed image, poses, personality and appearance travel with the pet. The original photo, custom lines and progress are opt-in. Progress includes its existing dates and scoring times. Seven-day history, pair totals, milestones and invitation settings stay private. Check the visible image itself before sharing.

- **🖼️ Local cutout** — Drop a photo, upload a file or paste a screenshot with `Ctrl+V`. AI background removal runs on your device and downloads the model on first use or after a cache reset. Solid-color removal and the eraser and restore brushes work offline.
- **🎬 Online redraw** — Generate a **2×2 four-pose sprite sheet (Idle / Walk / Sleep / Happy)** or single die-cut sticker in **Chibi sticker, Clay figure, Anime, or Pixel pal** style. Supports **Gemini, OpenAI-compatible, Volcengine (Doubao Seedream), and DashScope (Qwen)**.
  - In **API settings**, check the provider, model and destination before entering your key. Expand **Advanced provider settings** to switch providers, change the model or edit the endpoint.
  - **Before you send** — Check the provider, destination, model and image. Each redraw sends a copy of the original including its background, or the main image if an older pet lacks an original, along with a style prompt. The provider may charge you. Check billing after a timeout or disconnect.
  - **Zero-Cost Session Cache**: Switching back to previously generated styles in the same session is instant and incurs $0 extra API cost.
- **🍮 2.5D jelly physics.** Damped springs and 24 horizontal slices animate stretches, bounces and breathing. Drop a pet outside the play area and it returns to the nearest edge. Toys stay in bounds too.
- **💬 Speech bubbles and reminders** — Set daily, weekday-only or interval reminders. With a pet on the desktop, AnyPet checks every second, prioritizes reminder bubbles and requests a Windows notification. Sound and notifications depend on your settings. Stowing all pets pauses reminders.
- **👀 Living Eyes & Micro-Expressions**: Bring inanimate objects (mugs, plushies, figurines) to life with cursor-tracking animated eyes and rosy cheeks — happy `^ ^`, sleepy `u u`, dizzy `@ @`, angry brows, and bonked `> <`, paired with lightweight particles and zero-asset Web Audio synth SFX.
- **⚔️ Group play** — Two or more available pets can follow one another, play together, jump in sync, cuddle or spring an ambush. Automatic play skips pets that are asleep or busy with a toy. Right-click a pet and choose **Interaction → Sneak up on a pet** to start an ambush.
- **⌨️ Focus Safe & Global Boss Key**: Press **`Ctrl+Alt+H`** anywhere to instantly stow all pets (remembering your exact lineup) and press again to restore. Includes **click-through focus lock** and **launch on Windows startup**.
- **📦 Sharing and updates** — Import and export `.anypet` files from the wardrobe. The update panel supports optional background downloads and in-place installation after confirmation. Click the version in Studio and expand **Release history** for the offline release history.

---

## Getting Started

### 1. Installation

#### Option A: Windows installer (Chinese interface)
**[Download AnyPet-Setup-1.8.1.exe for Windows x64](https://github.com/JensenHeDev/anypet/releases/download/v1.8.1/AnyPet-Setup-1.8.1.exe)** · [SHA256SUMS.txt](https://github.com/JensenHeDev/anypet/releases/download/v1.8.1/SHA256SUMS.txt) · [Technical documentation](./docs/README.en.md). The installer is unsigned. Exit and back up your data first. When upgrading from v1.4.0 or earlier, [check the hash manually](./docs/releases/v1.8.1.md#english).

Since v1.4.1, the updater checks GitHub's official SHA-256 list after download, on cache reuse and before installation, including mirror downloads. If the list is unavailable, keep the file and select **Retry verification** when online. A mismatch requires a fresh download.

Replace or clear a key in **API settings**. If Windows protection is unavailable, choose **this session only** for this session. An unsuccessful migration can leave an old key in plain text. Retry once protection is available or clear the old key. Keep the data folder private.

Open **Wardrobe → Local snapshots & recovery** to manage the last two valid local snapshots or recover damaged memories separately. Snapshots can include private photos, dialogue and memories. They exclude AI settings and credentials. **Clear memories** clears this pet's memories from live data and valid local snapshots while preserving bond, lifetime counts and switches. Handle external backups, old folders and quarantined files separately.

To make a backup, exit AnyPet from the tray and copy `%APPDATA%\anypet-desktop\anypet-data`. Windows builds from v1.3.1 through v1.8.1 use this same folder. Keep it private as it may contain original photos, drafts and API settings. After restarting, check the version number and wardrobe.

#### Option B: Build from Source
Use Windows 10/11 x64 and **Node.js 22.12.0 or later**. The locked versions of `@electron/rebuild` and `node-abi` require this minimum. This release was built with Node.js 22.23.1.

```bash
# 1. Install dependencies (automatically runs copy:ort for local ONNX Runtime WASM assets)
npm ci

# 2. Run in development mode (Vite HMR + Electron)
npm run dev

# 3. Build and launch
npm start

# 4. Build Windows NSIS installer (outputs to release/)
npm run dist
```

After pulling changes, run `npm start` to rebuild and launch the current source.

### 2. Create a pet in Studio

1. Double-click the tray icon or right-click a pet and choose **Studio**. Drop a photo into Studio or paste it with `Ctrl+V`.
2. Choose **AI cutout** for local background removal or **Solid-color cutout** for solid-color removal. Refine the edges with the eraser and restore brushes. Optional cartoon generation sends your photo to your configured provider. For objects, enable **Add eyes** and drag the eyes in the preview.
3. Choose **Deploy to desktop** to place the pet on your desktop. Open **Wardrobe** to edit its profile, import an `.anypet` file or export a pet.

Choose **Import pet pack** in the wardrobe to preview the main image, poses and available extras in a v1 file. Confirming adds a new pet with its name and appearance, even if a pet already has that name. Personality and activity level, the original photo, dialogue, progress and immediate desktop placement are optional. Canceling saves nothing. Partnerships, memories and invitations stay on the source device.

Packages can be up to 48 MiB and support static PNG, JPEG and the two built-in vector sprites. Each image can be up to 16 MiB and 4096 pixels per side (8192 for the original). All images together must fit within 32 MiB and 40 million pixels. Resize large images or omit the original if the package exceeds these limits.

### 3. Desktop Interactions & Shortcuts

| Action | Effect |
| :--- | :--- |
| **Double-click / hold** | Hop twice or hold for 0.6 seconds for a hug. A head pat or snack can calm an annoyed pet. |
| **Right-click → Personality & profile** | Edit personality and dialogue. Review mood, bond level and interaction counts. |
| **Right-click → Play** | Choose Bouncy ball, Snack or Cardboard box. Click to throw a returned ball again or to coax a hiding pet out of its box. |
| **Right-click a toy / Esc** | Put the toy away. Esc works while the stage has focus. Stowing or enabling click-through also clears the toy. |
| **Throw into a group** | A deliberate throw can trigger a chain reaction. Toggle collisions independently in the pet menu. |
| **Left-click** | Poke the pet for a squishy bounce & playful speech bubble |
| **Drag & fling** | Pick up and toss with gravity, bounces & squash landings |
| **Fast horizontal shake** | Make the pet dizzy (`@ @` eyes + spinning stars) |
| **Rub across the head** | Head-pat mode (`^ ^` eyes, floating hearts & happy bubble) |
| **Right-click pet** | Tune scale/liveliness, toggle eyes/outline/roam, expand **Interaction** for interaction settings and ambushes, clone, edit, stow |
| **Global Boss Key `Ctrl+Alt+H`** | Instantly stow all pets from any app; press again to restore your exact lineup |
| **Top-bar Reminders** | Start a Pomodoro, configure daily and interval reminders, and choose a pet to deliver them |
| **System Tray Menu** | Select a monitor, recall pets, change the play area, end focus early, open Studio, stow/restore, toggle click-through or auto-launch, view the guide, changelog and updates |

The first interaction each day earns three extra points. Each activity can earn one point every 30 seconds. The five bond levels start at 0, 15, 35, 65 and 100 points. [See the unlocks and toy rules](./docs/releases/v1.4.0.md#bond-levels-and-controls).

Under **Interaction**, throw collisions, proactive greetings and automatic group play have separate switches that apply to all pets. Each pet has its own personality, activity setting and dialogue. Stowing all pets or enabling click-through clears the current toy.

### 4. CLI Quick Import (Optional)
Run PowerShell in the installation folder and replace the example photo path. The importer accepts regular PNG, JPEG, GIF and WebP files up to 32 MiB. Relative paths start in the directory where you run the command. Omit `--auto-deploy` to edit the photo in Studio first.

```powershell
& ".\万物桌宠 AnyPet.exe" --import="C:\path\to\photo.png" --name="Mochi" --auto-deploy
```

---

## Tests and releases

Run `npm test` for behavior and physics tests and `npm run test:desktop` for isolated offscreen Electron checks.

In a clean checkout run `npm ci`, `npm test` and `npm run test:desktop`. Set `ANYPET_DOC_SHOTS=1` for the desktop test to capture both languages, or use `ANYPET_DOC_SHOTS=en` for just the English profile and play menu. Run `npm run docs:render` for both localized headers and posters. Keep the lockfile, changelog, release notes and planned tag in sync.

`npm run dist` checks renderer types and version metadata, builds the x64 app and writes the installer, blockmap and `SHA256SUMS.txt` under `release/v<version>/`. Run `npm run release:verify` to compare them again. These commands are local. After an authorized upload to a publicly readable test release, run `npm run release:readback -- v1.8.1` to compare all three official assets with the local candidate. Verify upgrades on Windows and test older clients before marking it Latest.

## Architecture

[Roadmap](./docs/roadmap.en.md) · [Technical index and release checks](./docs/README.en.md) · [Architecture and storage](./docs/README.en.md#architecture-and-storage)

Built with **Electron 33 + React 18 + TypeScript + Vite** using a dual-window transparent stage architecture:

- **Companions and toys.** `Companion.ts` handles mood, gestures and dialogue. `ToyManager.ts` handles fetch, snacks and hide-and-seek. `ThrowCollisions.ts` tracks deliberate throws and chain reactions. `CompanionDialog.tsx` displays profiles and sharing choices.
- **Group play and reminders.** `PetInteractionManager.ts` coordinates group play. `StageApp.tsx` handles input, rendering and speech. The main process uses `reminderScheduler.ts` for daily, interval and focus alerts. It checks the display and deadlines again on wake. Monitor choice, play area and relative positions stay in the local `stage-layout.json`, outside wardrobe snapshots and shared pets.
- **2.5D Jelly Deformation (`JellyRenderer` + `PetEntity`)**: Three independent `Spring1D` damped springs (`scaleYSpring` with volume-preserving `scaleX = 1 / sqrt(scaleY)`, `bendXSpring`, `tiltSpring`) rendered across **24 horizontal slices** with alpha-channel inverse hit-testing.
- **Transparent stage** — Pixel-level hit tests control click-through. The renderer tracks pets, toys and particles in `prevDirtyRects` and `nextDirtyRects` to clear only affected areas on most frames. It caps pixel density at 1.5 and targets up to 20 FPS at rest or 45 FPS during activity.
- **Local AI and storage** — AnyPet loads the bundled ONNX Runtime WASM via `app://` and downloads model weights on first use with up to four parallel transfers. After a successful load the versioned model is cached in IndexedDB. The inference worker exits after two minutes of inactivity. Select **Clear model cache** to remove the saved model without affecting images or drafts. Pet metadata, multi-pose sprites and original photos are stored separately under `userData/anypet-data/`. The app batches bond and activity updates into `progress.json`.
- **Updates.** AnyPet checks GitHub Releases five seconds after startup. When a new installer is available, Studio shows the release notes after you finish editing or close other dialogs. If Studio is closed, AnyPet uses a desktop notification. Automatic reminders are limited to one per version every 24 hours. You can always open the update center from the version button or tray.
- **Installation.** The updater checks the official SHA-256 list after download, on cache reuse and before installation. Installation requires confirmation. Studio uses `lastSeenVersion` and the bundled `changelog.ts` to show updates since the previous version.

---

## 📄 License

This project is open-sourced under the [MIT License](./LICENSE).

- Free to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to preserving the copyright and permission notice.
- Provided "AS IS", without warranty of any kind.
