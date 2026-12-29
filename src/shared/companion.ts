import type { PetProfile } from './types';

export const traits = {
  clingy: ['黏人', '凑到手边，等你摸摸头'],
  proud: ['傲娇', '爱背过身，被撞会反击'],
  playful: ['调皮', '喜欢蹦跳和恶作剧'],
  timid: ['胆小', '靠得太快就会躲开'],
  lazy: ['慵懒', '睡得更早，也睡得更久'],
  curious: ['好奇', '跟着光标探索，喜欢围观'],
} as const;
export type Personality = keyof typeof traits;
export const moods = {
  calm: '平静', happy: '开心', sad: '委屈', angry: '生气', bored: '无聊',
  shy: '害羞', excited: '兴奋', sleepy: '困倦', curious: '好奇',
};
export type Mood = keyof typeof moods;

export function personality(pet: Pick<PetProfile, 'personality' | 'liveliness'>): Personality {
  if (pet.personality && Object.hasOwn(traits, pet.personality)) return pet.personality;
  return pet.liveliness === 'calm' ? 'lazy' : pet.liveliness === 'hyper' ? 'playful' : 'curious';
}

export const levels = [
  { at: 0, name: '初次见面', perk: '戳戳、摸头和抱抱' },
  { at: 15, name: '有点熟悉', perk: '专属问候' },
  { at: 35, name: '好朋友', perk: '主动求摸头' },
  { at: 65, name: '形影不离', perk: '主动靠近陪伴' },
  { at: 100, name: '心有灵犀', perk: '抱抱爱心雨' },
];
export function levelOf(points: number) {
  return levels.filter(l => l.at <= points).length;
}

export const activities = {
  poke: '戳戳', pet: '摸头', hug: '抱抱', throw: '抛飞', ball: '接球', food: '投喂', box: '躲猫猫',
};
export type Activity = keyof typeof activities;
export interface Progress {
  points: number;
  lastDay: string;
  counts: Record<Activity, number>;
  rewards: Partial<Record<Activity, number>>;
  mood: Mood;
  moodUntil: number;
}

export function cleanLines(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((s): s is string => typeof s === 'string')
    .map(s => s.trim().slice(0, 60)).filter(Boolean))].slice(0, 10);
}

export function normalizeProgress(raw?: Partial<Progress>): Progress {
  const safe = (value = 0) => Number.isSafeInteger(value) && value > 0 ? value : 0;
  const counts = {} as Progress['counts'];
  const rewards: Progress['rewards'] = {};
  for (const key of Object.keys(activities) as Activity[]) {
    counts[key] = safe(raw?.counts?.[key]);
    if (raw?.rewards?.[key]) rewards[key] = Math.min(Date.now(), safe(raw.rewards[key]));
  }
  return {
    points: Math.min(100, safe(raw?.points)), counts, rewards,
    lastDay: typeof raw?.lastDay === 'string' ? raw.lastDay.slice(0, 10) : '',
    mood: raw?.mood && Object.hasOwn(moods, raw.mood) ? raw.mood : 'calm',
    moodUntil: safe(raw?.moodUntil),
  };
}

export function moodOf(p?: Progress, time = Date.now()): Mood {
  return p && p.moodUntil > time ? p.mood : 'calm';
}

export function record(p: Progress, action: Activity, now: number): Progress {
  const d = new Date(now);
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
  const bonus = p.lastDay === day ? 0 : 3;
  const reward = now - (p.rewards[action] ?? -Infinity) >= 30_000;
  return {
    ...p, lastDay: day,
    counts: { ...p.counts, [action]: p.counts[action] + 1 },
    points: Math.min(100, p.points + bonus + (reward ? 1 : 0)),
    rewards: reward ? { ...p.rewards, [action]: now } : p.rewards,
  };
}

export type ShareOptions = { original?: boolean; progress?: boolean; lines?: boolean };
export function packPet(pet: PetProfile, opts: ShareOptions = {}) {
  const { name, imageDataUrl, poses, width, height, scale, liveliness, outlineEnabled, flipOnWalk, eyes } = pet;
  return {
    name, imageDataUrl, poses, width, height, scale, liveliness, outlineEnabled, flipOnWalk, eyes,
    personality: personality(pet),
    ...(opts.original === true && pet.originalImageDataUrl ? { originalImageDataUrl: pet.originalImageDataUrl } : {}),
    ...(opts.lines === true ? { customLines: cleanLines(pet.customLines) } : {}),
    ...(opts.progress === true && pet.progress ? { progress: pet.progress } : {}),
  };
}
