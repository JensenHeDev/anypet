import { activities, levelOf, type Activity, type Progress } from './companion';

export type Toy = Extract<Activity, 'ball' | 'food' | 'box'>;
export type Milestone = { day: string } & (
  | { kind: 'first'; toy: Toy }
  | { kind: 'level'; level: number }
  | { kind: 'ball'; count: 10 | 50 }
);

export interface MemoryDay {
  day: string;
  counts: Progress['counts'];
  // Keep the last completion of each toy, including ties for yesterday's leader.
  lastPlayedAt: Partial<Record<Toy, number>>;
  // Only the two most recent distinct categories, no individual event log.
  // Older daily summaries don't have this ordering.
  recentActions?: Activity[];
}

export interface MemoryOptions {
  recording: boolean;
  invitations: boolean;
}

export interface PetMemory extends MemoryOptions {
  days: MemoryDay[]; // newest local date first
  milestones: Milestone[]; // oldest first, independent of the seven-day window
}

export const milestoneLimit = 20;

export function emptyMemory(): PetMemory {
  return { recording: false, invitations: false, days: [], milestones: [] };
}

export function isToy(value: unknown): value is Toy {
  return value === 'ball' || value === 'food' || value === 'box';
}

// Date arithmetic uses local calendar fields. A day need not contain 24 hours.
export function localDay(now: number, offset = 0): string {
  const date = new Date(now);
  date.setDate(date.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [String(date.getFullYear()).padStart(4, '0'), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function recentMemory(memory: PetMemory, now: number): PetMemory {
  const first = localDay(now, -6), today = localDay(now);
  return {
    ...memory,
    days: memory.days.filter(d => d.day >= first && d.day <= today),
    milestones: memory.milestones.slice(-milestoneLimit),
  };
}

// Rank all toys before applying the evidence threshold. A one-day winner
// cannot make a less popular runner-up the favorite. Ties keep only totals.
export function toyPreference(memory: PetMemory, now: number) {
  const counts = { ball: 0, food: 0, box: 0 };
  const days = recentMemory(memory, now).days;
  const toys = Object.keys(counts) as Toy[];
  for (const toy of toys) {
    for (const day of days) counts[toy] += day.counts[toy];
  }
  const [first, second] = toys.sort((a, b) => counts[b] - counts[a]);
  const favorite = counts[first] >= 3 && counts[first] > counts[second] &&
    new Set(days.filter(d => d.counts[first] > 0).map(d => d.day)).size >= 2 ? first : undefined;
  return { counts, favorite };
}

export function earnedMilestones(
  before: Progress, after: Progress, action: Activity, now: number, existing: Milestone[]
): Milestone[] {
  const count = after.counts[action];
  if (count !== before.counts[action] + 1) return [];
  const day = localDay(now);
  const awards: Milestone[] = [];
  // A growth-only recovery may have rolled a lifetime counter back without
  // rolling back its memory. Keep the original dated award in that case.
  if (isToy(action) && count === 1 && !existing.some(m => m.kind === 'first' && m.toy === action)) {
    awards.push({ day, kind: 'first', toy: action });
  }
  if (action === 'ball' && (count === 10 || count === 50) &&
      !existing.some(m => m.kind === 'ball' && m.count === count)) {
    awards.push({ day, kind: 'ball', count });
  }
  const level = levelOf(after.points);
  if (level > levelOf(before.points) && !existing.some(m => m.kind === 'level' && m.level === level)) {
    awards.push({ day, kind: 'level', level });
  }
  return awards;
}

export function changeMemoryOptions(memory: PetMemory, patch: Partial<MemoryOptions>): PetMemory {
  const recording = patch.recording === undefined ? memory.recording : patch.recording === true;
  const invitations = recording && (patch.invitations === undefined ? memory.invitations : patch.invitations === true);
  return { ...memory, recording, invitations };
}

// The caller supplies completed facts only. Lifetime counters and awards are
// deliberately independent, so old progress cannot fabricate dated memories.
export function recordMemory(
  memory: PetMemory, action: Activity, now: number, earned: Milestone[] = []
): PetMemory {
  const recent = recentMemory(memory, now);
  if (!recent.recording || !Object.hasOwn(activities, action)) return recent;
  const day = localDay(now);
  const today = recent.days[0]?.day === day ? recent.days.shift() : undefined;
  const counts = today ? { ...today.counts } :
    Object.fromEntries(Object.keys(activities).map(key => [key, 0])) as Progress['counts'];
  counts[action] = Math.min(Number.MAX_SAFE_INTEGER, counts[action] + 1);
  const lastPlayedAt = { ...today?.lastPlayedAt };
  if (isToy(action)) lastPlayedAt[action] = now;
  const recentActions = [action, ...(today?.recentActions ?? []).filter(key => key !== action)].slice(0, 2);
  recent.days.unshift({ day, counts, lastPlayedAt, recentActions });
  recent.milestones = [...recent.milestones, ...earned].slice(-milestoneLimit);
  return recent;
}
