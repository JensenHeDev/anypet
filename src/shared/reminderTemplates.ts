import type { PetReminderRule } from './types';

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
