import type { PetReminderRule } from './types';

export function validReminderSchedule(rule: PetReminderRule) {
  if (rule.kind === 'daily') return typeof rule.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(rule.time);
  const minutes = rule.intervalMinutes;
  return rule.kind === 'interval' && typeof minutes === 'number' && Number.isInteger(minutes) &&
    minutes >= 1 && minutes <= 480;
}

export function validReminder(rule: PetReminderRule) {
  return !!rule && typeof rule.id === 'string' && !!rule.id.trim() && typeof rule.enabled === 'boolean' &&
    typeof rule.message === 'string' && !!rule.message.trim() &&
    (rule.petId === undefined || typeof rule.petId === 'string') &&
    (rule.weekdaysOnly === undefined || typeof rule.weekdaysOnly === 'boolean') && validReminderSchedule(rule);
}

export type ReminderPreset = Omit<PetReminderRule, 'id' | 'enabled'>;

// Legacy IDs identify the disabled rules that older versions added on first run.
// Newly added reminders always get independent IDs, even for the same template.
export const reminderTemplates = [
  {
    legacyId: 'rem-lunch', label: '午餐 · 12:00',
    preset: { kind: 'daily', time: '12:00', weekdaysOnly: false, message: '🍚 干饭时间到啦！别忘了吃午饭~' },
  },
  {
    legacyId: 'rem-offwork', label: '下班 · 工作日 18:00',
    preset: { kind: 'daily', time: '18:00', weekdaysOnly: true, message: '🎉 到点下班啦！快收拾东西准备溜~' },
  },
  {
    legacyId: 'rem-sleep', label: '睡觉 · 23:00',
    preset: { kind: 'daily', time: '23:00', weekdaysOnly: false, message: '🌙 夜深啦，主人早点休息哦~' },
  },
  {
    legacyId: 'rem-water', label: '喝水 · 每 45 分钟',
    preset: { kind: 'interval', intervalMinutes: 45, message: '💧 主人该喝口水、活动一下颈椎啦~' },
  },
] satisfies { legacyId: string; label: string; preset: ReminderPreset }[];
