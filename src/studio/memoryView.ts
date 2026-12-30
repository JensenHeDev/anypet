import { activities, levels, type Activity } from '../shared/companion';
import {
  isToy, localDay, recentMemory, toyPreference,
  type MemoryDay, type Milestone, type PetMemory, type Toy,
} from '../shared/memory';

export const toyNames = { ball: '弹力球', food: '小零食', box: '纸箱' };
const firstPlay = { ball: '第一次接住球', food: '第一次投喂', box: '第一次躲进纸箱' };
const labels = { ...activities, box: '躲进纸箱' };
const actions = Object.keys(activities) as Activity[];

export interface MemoryFact {
  day: string;
  text: string;
  toy?: Toy;
}

function milestoneFact(event: Milestone): MemoryFact {
  const { day } = event;
  switch (event.kind) {
    case 'first': return { day, text: firstPlay[event.toy], toy: event.toy };
    case 'ball': return { day, text: '累计接住第 ' + event.count + ' 个球', toy: 'ball' };
    case 'level': return { day, text: '亲密度达到 Lv.' + event.level + ' · ' + levels[event.level - 1].name };
  }
}

function dailyFacts(summary: MemoryDay): MemoryFact[] {
  const { day, counts, lastPlayedAt, recentActions } = summary;
  const last = (key: Activity) => isToy(key) ? lastPlayedAt[key] ?? 0 : 0;
  // Older archives only ordered toys. Keep the other facts grouped by date.
  const keys = actions.filter(key => counts[key]).sort((a, b) => last(b) - last(a));
  return [...new Set([...(recentActions ?? []), ...keys])].map(key => ({
    day, text: labels[key] + ' ' + counts[key] + ' 次', toy: isToy(key) ? key : undefined,
  }));
}

export function memoryView(memory: PetMemory, now: number) {
  const data = recentMemory(memory, now);
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = localDay(now, -i);
    const summary = data.days.find(d => d.day === day);
    return { day, facts: summary ? dailyFacts(summary) : [] };
  });
  const milestones = data.milestones.map(milestoneFact).reverse();
  // A first play and its daily total describe the same game. Older awards
  // remain visible even after the last seven daily summaries have expired.
  const daily = week.flatMap(d => d.facts).map(fact => {
    const { day, toy } = fact;
    if (toy && data.days.find(d => d.day === day)?.counts[toy] === 1 &&
        data.milestones.some(m => m.kind === 'first' && m.day === day && m.toy === toy)) {
      return { ...fact, text: firstPlay[toy] };
    }
    return fact;
  });
  const recent = [...daily, ...milestones.filter(m =>
    !m.toy || !daily.some(f => f.day === m.day && f.toy === m.toy))]
    .sort((a, b) => b.day.localeCompare(a.day)).slice(0, 2);
  return { week, recent, milestones, preference: toyPreference(data, now) };
}
