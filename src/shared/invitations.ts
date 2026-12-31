import { DEFAULT_LANGUAGE, translateText, type AppLanguage } from '../shared/i18n';
import type { Personality } from './companion';
import type { Toy } from './memory';
import type { GlobalSettings } from './types';

export const invitationWait = 90_000;
export const invitationDuration = 8_000;

// The stage receives one fact, never a pet's history or opt-in settings.
export interface PlayInvitation {
  petId: string;
  day: string;
  toy: Toy;
  count: number;
  expiresAt: number;
}

// null means no more attempts until the local date or wardrobe changes.
export type InvitationResult = PlayInvitation | { retryMs: number } | null;

export function allowInvitations(settings: GlobalSettings) {
  return !settings.lockedClickThrough && settings.bubblesEnabled !== false &&
    settings.autonomousEnabled !== false;
}

export const playAgain = { ball: '再来一球', food: '再喂一次', box: '再玩纸箱' };

// Keep the factual part independent of personality. Yesterday alone is
// never evidence of a longer-term preference.
const prompts: Record<Personality, Record<Toy, string>> = {
  clingy: { ball: '今天也陪我接一球吧？', food: '今天也喂我一口嘛？', box: '再陪我玩躲猫猫吧？' },
  proud: { ball: '你想再扔一球也行。', food: '再来一口也不是不行。', box: '你要找，我就再躲一次。' },
  timid: { ball: '这次可以扔近一点吗？', food: '我可以再尝一小口吗？', box: '我再躲一次，你轻轻找好吗？' },
  playful: { ball: '这回扔高点，看我的！', food: '再来一口，看我一跳多高！', box: '再来！这回你肯定找不到我！' },
  lazy: { ball: '哈欠……再接一球就歇会儿？', food: '唔，再吃一口就打个盹？', box: '再让我钻进去眯一会儿吧？' },
  curious: { ball: '猜猜这次球会弹到哪儿？', food: '今天的零食是什么味道？', box: '再看看箱子里有什么？' },
};

export function invitationText({ toy, count }: PlayInvitation, trait: Personality, language: AppLanguage = DEFAULT_LANGUAGE) {
  if (language === 'en-US') {
    const fact = {
      ball: 'Yesterday I caught ' + count + (count === 1 ? ' ball.' : ' balls.'),
      food: 'You fed me ' + count + (count === 1 ? ' time' : ' times') + ' yesterday.',
      box: 'Yesterday I hid in a box ' + count + (count === 1 ? ' time.' : ' times.'),
    };
    return fact[toy] + ' ' + translateText(prompts[trait][toy], language);
  }
  const fact = { ball: '我接住了 ' + count + ' 个球', food: '你喂了我 ' + count + ' 次',
    box: '我躲进纸箱 ' + count + ' 次' };
  return '昨天' + fact[toy] + '。' + prompts[trait][toy];
}
