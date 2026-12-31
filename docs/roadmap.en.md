# AnyPet roadmap

[中文路线图](./roadmap.zh-CN.md) · [Technical documentation](./README.en.md) · [User guide](../README.en.md)

## Current work

[v1.8.1](./releases/v1.8.1.md#english) added batch wardrobe controls, reminder templates and a Pomodoro timer. [v1.8.2](./releases/v1.8.2.md#english) adds English and Simplified Chinese. Existing wardrobes keep their Chinese interface until the user chooses a language. Names, lines, drafts and saved reminders keep their original text.

Regression checks cover fresh and migrated wardrobes, live switching, saved preferences after restart, tray entries, notifications and both sets of documentation. Track signing, physical installations, monitor hot-plugging and the seven-day trial separately. Automated coverage cannot establish those results.

## Historical plan

The original baseline was the Windows x64 build of [v1.4.0](./releases/v1.4.0.md) at `bc5ff46`. Development and local regression work covered 24 stages. The v1.4.1 through v1.7.0 candidates were combined into [v1.8.0](./releases/v1.8.0.md). The [six-version report](./releases/v1.8.0-validation.zh-CN.md) records what was tested and which real-device checks remain open. The estimates and targets below describe the original plan.

### Priorities and estimates

The first two updates protect the work people have already put into their photos, dialogue and bond progress. With that foundation, a pet can remember a game and invite its owner to play again.

| Milestone | User outcome | Developer days | Acceptance target |
| --- | --- | ---: | --- |
| v1.4.1 | Recover a damaged wardrobe and verify downloads | 5–8 | Survive interrupted writes and block unverified installs |
| v1.4.2 | Lighter settings updates and private images | 4–7 | No image writes for settings changes and safe configuration migration |
| v1.5.0 | Seven days of history and optional invitations | 10–14 | Accurate offline memories, including for pets at maximum bond |
| v1.6.0 | Pin a display, draw a play area and focus | 8–12 | Recover from disconnection and preserve reminder choices |
| v1.7.0 | Resume drafts and fix one pose | 10–15 | Work offline without changing the original or other poses |
| v1.8.0 | Play catch together and preview imports | 8–12 | Release both pets after interruptions and keep v1 packs readable |

For one developer working five days per week, the estimate was 19–29 days through v1.5.0 and 45–68 days for all six milestones. External trials, signing and device availability were separate. The two-week fallback paired recovery work with a sample wardrobe demonstrating yesterday’s catch and today’s invitation.

### Why these came first

The original [store](../electron/petStore.ts) batched growth writes roughly every 2.5 seconds, but a failed index read could still lead to a default wardrobe. A settings change could rewrite up to 60 images for ten pets with four poses, a main image and an original. That figure was a code estimate. [Update downloads](../electron/updateService.ts) relied heavily on file length. The single transparent stage followed the pointer’s screen and checked reminders every second. The editor already supported brush undo, locked originals and pose previews, but edits could be lost between sessions.

At baseline, Node.js 22.23.1 passed 18 unit tests, renderer type checking and the isolated desktop suite. Some bundles exceeded 500 kB. Installation, sleep, mixed display scales and sustained performance still required separate measurements. The priorities came from code inspection and product judgment.

## v1.4.1 — Recovery and updates

1. Create starter pets only in an empty wardrobe. On missing, unreadable, corrupt or newer data, pause saving and offer recovery, retry and access to the data folder.
2. Decode new images before replacing the index. Validate a temporary index on the same volume, preserve the old index and its images, then clean up unreferenced files after a successful commit.
3. Keep two usable snapshots, share unchanged assets and exclude provider secrets. Save before migration or restoration. Stop on low disk space. Explain that backups contain personal photos.
4. Repair missing main images individually, fall back to the main image for missing poses and recover growth independently. Exercise empty, v1.3.1 and v1.4.0 saves. Interrupt image writes, index replacement and cleanup. Restart into a complete old or new state.

Generate `SHA256SUMS.txt` for the exact installer. Check downloads, cached files and the file about to run against the official digest, including when a mirror supplies the bytes. Cover cancellation, disconnection, missing checksums and same-size damaged fixtures. Keep installation disabled if verification fails. Older clients need [manual checking instructions](./releases/v1.8.1.md#english). Windows publisher signing is a separate step.

## v1.4.2 — Privacy and performance

- Toggle sound 20 times for ten four-pose pets and count image writes. The target is zero. A sleep-pose replacement must preserve every other image.
- Send active sprites to the stage and thumbnails to Studio. Load originals for explicit edits and exports. Move provider secrets into Electron `safeStorage` in the main process. Verify migration with dummy data and allow session-only use if system protection is unavailable.
- Stop drawing when all pets are stowed, reset elapsed time on resume and load cutout code on demand. Compare 1, 5 and 10 pets at idle, during dragging, during catch and while stowed. Warm up for 30 seconds, measure three minutes and repeat three times under identical display and power conditions. Track median CPU, peak memory and p95 frame time. Target zero stowed frames and at most a 10% interaction slowdown against baseline.
- Evaluate Electron upgrades separately from storage changes. Check transparent windows, click-through, tray shortcuts, WASM and installer upgrades. See [measurements](./releases/v1.4.2-validation.zh-CN.md) and [raw counts](./releases/v1.4.2-benchmark.json).

## v1.5.0 — Remember a game

Tangerine catches three balls on Monday. On Tuesday, after startup, it can ask to play again. The user can accept or decline. After the first cardboard-box game, the profile shows both dated events. This works offline with the existing toys and speech bubbles.

### Recording and privacy

Each main pet can retain seven local calendar days of counts across seven activities. The profile shows two recent facts and expands to a week. A favorite needs a clear lead, at least three completions and play on two separate days. A tie shows counts only. Yesterday’s most frequent toy can inspire an invitation, with the latest completion breaking a tie.

Keep up to 20 milestones for first toy completions, bond levels and the 10th and 50th catches. Count actual completions after reaching 100 points. Misses, cancellations and temporary clones do not count. Never infer dates from old totals. Clearing history keeps lifetime counts and removes the pet’s history from managed snapshots. Copies outside the app remain private backups that users must manage themselves.

[Memory storage](../electron/memoryStore.ts) records structured activity facts. It excludes window titles, screen contents, typing and pointer trails. Sharing excludes local history even when growth is selected. Inspect exported files and remind users that the visible image itself may contain personal information.

### Invitations and trial

Recording and invitations start off. Allow at most one invitation across all pets per local day, after 90 seconds of uptime and eight seconds at most on screen. Skip busy, sleeping, dragged, stowed or locked pets, focus sessions and disabled bubbles or autonomous behavior. Reminders take priority. Six personalities can express the same facts differently. Check availability again when the user accepts.

Use a fixed clock to check midnight, declining, restarting, switching pets, stale requests and days without a game. The [trial plan](./releases/v1.5.0-trial.zh-CN.md) proposed 8–12 volunteers for seven days, including multi-pet and maximum-bond users. Ask about discovery on day one, recall on day three and continued use on day seven. The target was six of eight completed trials with a correct example and no unwanted invitations, duplicate points or hidden reminders. These were study goals. See the [validation record](./releases/v1.5.0-validation.zh-CN.md) for results.

## v1.6.0 — Displays and focus

Move the group as one stage, remember normalized positions and fall back to the primary display if a pinned screen disconnects. Test negative coordinates, 100% and 150% scaling, hidden taskbars and recall. Use shared bounds for movement, collisions, landing and toys. Warn when the largest pet cannot fit.

Offer 25, 50 or custom focus minutes. Keep temporary restrictions separate from saved preferences. Continue reminders unless muted, respect the global stow shortcut and avoid a burst of missed alerts on resume. One main-process scheduler handles daily, weekday, interval and focus events. Test clock changes, midnight and sleep with a controlled clock. [Validation record](./releases/v1.6.0-validation.zh-CN.md)

## v1.7.0 — Studio and pose repair

Save originals, working images, crop, eyes and poses in independent local drafts. Show disk usage and allow individual deletion. Replace one pose from a transparent PNG, align the feet against Idle and preview before committing. Reopen the draft and compare the other three poses and original byte for byte.

Distinguish runtime readiness, model download, caching and failure. Keep brushes and solid-color tools available offline. Show the provider, image and potential cost before online redraw. Avoid automatic retries on billable requests. Cover wide, narrow, translucent and uneven samples. [Validation record](./releases/v1.7.0-validation.zh-CN.md)

## v1.8.0 — Two-pet catch and sharing

Two idle main pets share one ball. Count a round after the return catch. Dragging, stowing, deletion or a mode change releases both pets. Use stable IDs so renaming preserves totals. Celebrate the third round once and remove the pair when either pet is deleted.

Preview v1 packs before writing to the wardrobe. Offer appearance-only import and optional extras. Check image decoding, dimensions and aggregate limits. Reject corrupt or unknown formats without leaving partial pets. Local relationships, invitations and memories stay on the source device. [Regression report](./releases/v1.8.0-validation.zh-CN.md)

## Release checklist

The original sequence reserved day one for fixtures, days two through four for recovery, and days five through eight for verification and installation checks. Privacy work followed for 4–7 days, then memory work for 10–14 days before external trials.

- Run a clean dependency install, both type checks, unit tests and desktop tests. Follow the [build instructions](./README.en.md#build-and-validation).
- Build Windows x64 packages and separately test fresh installs and upgrades on Windows 10 and 11. Keep older save fixtures for migration.
- Check edits, lines, bubbles, stowing, click-through, shortcuts, tray controls, reminders, offline use and resume. Inspect the contents of default and opt-in shares.
- Compare version metadata, changelog, guides, tag, installer and checksums. Stop rollout for unrecoverable saves, failed integrity checks, unintended private exports or click-through lockouts. Preserve the affected save and restore a compatible snapshot before downgrading.

## When to consider v2.0

Keep personal photos, offline play and quiet controls central. Defer mandatory accounts, public trading, hunger penalties, always-on microphones and screen reading. Consider small experiments if users need more control over reactions, smoother motion or independent displays.

| User need | Smallest experiment | Continue when |
| --- | --- | --- |
| Teach a response | Local trigger, line and expression with preview and an off switch | Users can configure it without code and reminders stay visible |
| Smoother motion | One transparent PNG sequence with a single-image fallback | Old pets still work and frame times remain acceptable |
| Independent displays | Two stages with the main process tracking ownership | Each pet appears once, notifications stay unique and disconnects recover |
