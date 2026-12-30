import type { Toy } from './memory';
import type { MovementMode } from './types';

// A manual game is independent of invitation consent and the daily quota.
export const replayLifetime = 2500;
export interface ReplayRequest {
  petId: string;
  toy: Toy;
  mode: MovementMode;
  issuedAt: number;
}

export const replayMessages = {
  started: '已放上桌面，完成互动后才会计数。',
  stowed: '请先在衣柜中把这只宠物放上桌面。',
  missing: '请先在衣柜中补好这只宠物的主图。',
  locked: '请先关闭防误触，再玩一次。',
  focusing: '正在陪你专注，可在托盘提前结束。',
  sleeping: '它睡着了，等它醒来再玩吧。',
  occupied: '桌面上已有玩具，请先收起或等这轮结束。',
  busy: '桌宠正在忙，请稍后再试。',
  expired: '请求已过期或桌面已变化，请再试一次。',
  unavailable: '暂时无法连接舞台，请稍后再试。',
};
export type ReplayStatus = keyof typeof replayMessages;

export function replayExpired(request: ReplayRequest, now: number, clock: 'main' | 'stage' = 'main') {
  const age = now - request.issuedAt;
  // On Windows Chromium's millisecond clock can trail Node's by one
  // tick on IPC delivery. The issuing process still rejects any rollback.
  return !Number.isFinite(age) || age < (clock === 'stage' ? -1 : 0) || age >= replayLifetime;
}
