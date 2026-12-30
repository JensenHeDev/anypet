import type { GlobalSettings, UpdateStatePayload } from './types';

const REMINDER_INTERVAL = 24 * 60 * 60 * 1000;

// Both the tray notification and the workshop dialog count as a reminder.
export function updatePromptDue(
  update: UpdateStatePayload,
  settings: Pick<GlobalSettings, 'lastUpdatePromptVersion' | 'lastUpdatePromptAt'>,
  now = Date.now(),
): boolean {
  if (!update.fromBackgroundCheck || !update.latestVersion || !update.assetName) return false;
  // An automatic download can start before React paints the available state.
  if (update.stage !== 'available' && update.stage !== 'downloading' && update.stage !== 'downloaded' &&
      update.stage !== 'verification-pending') return false;
  const last = settings.lastUpdatePromptAt;
  return settings.lastUpdatePromptVersion !== update.latestVersion ||
    !last || last > now || now - last >= REMINDER_INTERVAL;
}
