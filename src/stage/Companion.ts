import { DEFAULT_LANGUAGE, translateText, type AppLanguage, formatText } from '../shared/i18n';
import { activities, levelOf, levels, moodOf, normalizeProgress, personality, record, withMood,
  type Activity, type Mood, type Progress, type StageReaction } from '../shared/companion';
import type { PetProfile } from '../shared/types';
import type { PetEntity } from './PetEntity';

const lines = {
  poke: ['别戳啦，好痒！', '找我玩吗？', '我在呢。', '弹性合格吗？'],
  double: ['一、二，起跳！', '再来个双响！', '弹两下，接住我！'],
  pet: ['呼噜呼噜，好舒服。', '下巴也要摸摸。', '就是这里！', '头发都被你揉乱啦。'],
  throw: ['高空兜风！', '我要办航空会员！', '哇，窗外好高！', '落地请给满分。'],
  hug: ['让我再靠一会儿。', '充满电啦！', '抱紧一点。'],
  attack: ['看招！', '嘘，悄悄过去……', '冲鸭！'],
  knocked: ['谁撞我啦！', '哎哟，星星好多。', '这下我可记住了。'],
  nuzzle: ['挤一挤更暖和。', '蹭蹭好运！', '你也在这儿呀。'],
  wake: ['我梦见自己会飞。', '唔，刚才睡着了？', '伸个懒腰。'],
  sleep: ['借个角落眯一会儿。', '给我留点小零食……'],
  // Unscheduled chatter must not ask to play again after a refusal.
  idle: ['发一会儿呆。', '刚刚有朵云飘过。', '我就在这儿陪你。'],
  hello: ['又见面啦！', '我来报到啦。'],
  curious: ['那是什么？', '让我看看。'],
  startled: ['慢一点嘛！', '吓我一跳！'],
  ball: ['接住了！换你啦。', '看我的回传！', '再扔一次！'],
  food: ['好香！', '再来一口！', '咔嚓咔嚓，真好吃。'],
  box: ['看不见我吧？', '这个小窝刚好。', '猜猜我在哪儿？'],
};
export type LifeEvent = keyof typeof lines;
const reactions: Record<LifeEvent, Mood> = {
  poke: 'curious', double: 'excited', pet: 'happy', hug: 'shy', throw: 'excited',
  attack: 'excited', knocked: 'sad', nuzzle: 'happy', sleep: 'sleepy', wake: 'happy',
  idle: 'bored', hello: 'happy', curious: 'curious', startled: 'shy',
  ball: 'excited', food: 'happy', box: 'curious',
};

const pettingLines = {
  clingy: '别走，再摸十秒嘛。', proud: '才、才没有很舒服呢。', playful: '摸完该追我啦！',
  timid: '你的手好暖呀。', lazy: '就这样让我睡着吧……', curious: '轮到我摸摸你了吗？',
};

function greeting(time: number, level: number) {
  const date = new Date(time);
  const hour = date.getHours();
  if (hour >= 23 || hour < 5) return '夜深了，咱们都早点休息吧。';
  if (date.getDay() === 5 && hour >= 16) return '周五啦，准备好下班了吗？';
  if (date.getDay() === 1 && hour < 10) return '周一早上，一起慢慢醒神吧。';
  if (level >= 2) return '老朋友，今天也给你留了个位置！';
  if (hour < 10) return '早呀，今天也一起加油。';
  if (hour === 12) return '中午好，吃饭了吗？';
  return '';
}

// Short lived gesture memory belongs to the live pet, never to a shared sprite or a clone's owner.
export class Companion {
  public progress: Progress;
  private lastLine = '';
  private lastTap = -Infinity;
  private taps = 0;
  private nextAct = 3 + Math.random() * 6;
  private greeted = false;
  private lastCursor?: { x: number; y: number };
  private lastStartle = -Infinity;
  private nextCustom = 0;

  constructor(profile: PetProfile) {
    this.progress = normalizeProgress(profile.progress);
  }

  public react(pet: PetEntity, event: LifeEvent, now = Date.now(), language: AppLanguage = DEFAULT_LANGUAGE) {
    const trait = personality(pet.profile);
    const previous = moodOf(this.progress, now);
    const lastLevel = levelOf(this.progress.points);
    let urgent = false;
    let text = '';
    let mood = reactions[event];
    if (event === 'poke') {
      const elapsed = now - this.lastTap;
      this.taps = elapsed < 1800 ? this.taps + 1 : 1;
      this.lastTap = now;
      if (this.taps >= 3) {
        text = this.taps >= 5 ? '哼！我要去那边冷静一下。' : '又戳我！让我歇会儿嘛。';
        mood = 'angry';
        pet.retreat();
        urgent = this.taps === 3 || this.taps === 5;
      } else if (this.taps === 2 && elapsed <= 350) {
        event = 'double';
        mood = 'excited';
        pet.celebrate();
        urgent = true;
      } else if (this.taps === 2) {
        text = '怎么又戳我呀？';
        urgent = true;
      }
    } else if (event === 'pet' || event === 'hug' || event === 'food') {
      this.taps = 0;
      if (previous === 'angry' || previous === 'sad') {
        text = '好吧，原谅你啦。';
        urgent = true;
        mood = 'happy';
      } else if (event === 'pet' && Math.random() < 0.48) text = pettingLines[trait];
    } else if (event === 'hello') {
      text = greeting(now, lastLevel);
    } else if (event === 'idle' && lastLevel >= 3) {
      text = '能摸摸我的头吗？';
    } else if (event === 'throw' && trait === 'timid') {
      text = '下次轻点放我下来嘛。';
      mood = 'sad';
    }
    const action = event === 'double' ? 'poke' : event;
    let completion: StageReaction['completion'];
    if (!pet.profile.clonedFrom && Object.hasOwn(activities, action)) {
      const key = action as Activity;
      this.progress = record(this.progress, key, now);
      completion = { action: key, count: this.progress.counts[key] };
    }
    const newLevel = levelOf(this.progress.points);
    const custom = pet.profile.customLines;
    let userLine = false;
    if (newLevel > lastLevel) {
      text = formatText(language, '我们已经是「{0}」啦！', translateText(levels[newLevel - 1].name, language));
      urgent = true;
    } else if (!urgent && custom?.length && ['poke', 'hug', 'pet', 'idle', 'hello'].includes(event)) {
      // Alternate custom lines with contextual replies.
      const index = this.nextCustom++;
      if (index % 2 === 0) {
        userLine = true;
        text = custom[(index / 2) % custom.length];
      }
    }
    this.progress = withMood(this.progress, mood, now);
    const candidates = lines[event].filter(s => s !== this.lastLine);
    if (!text || text === this.lastLine) {
      userLine = false;
      text = candidates[Math.floor(Math.random() * candidates.length)];
    }
    this.lastLine = text;
    this.nextAct = 14 + Math.random() * 18;
    return { text: userLine ? text : translateText(text, language), urgent: urgent || ['hug', 'ball', 'food', 'box'].includes(event), mood, completion };
  }

  public observe(pet: PetEntity, x: number, y: number, now: number): boolean {
    const prev = this.lastCursor;
    this.lastCursor = { x, y };
    if (!prev || personality(pet.profile) !== 'timid' || now - this.lastStartle < 8000 ||
        !pet.isAvailableForInteraction() || pet.state === 'sleep') return false;
    if (Math.hypot(x - prev.x, y - prev.y) < 28 || Math.hypot(x - pet.x, y - pet.y + 60) > 145) return false;
    this.lastStartle = now;
    pet.retreat(x);
    return true;
  }

  public update(pet: PetEntity, dt: number, cursor: { x: number; y: number }): LifeEvent | undefined {
    this.nextAct -= dt;
    if (this.nextAct > 0 || pet.state !== 'idle' || !pet.isAvailableForInteraction()) return;
    if (!this.greeted) {
      this.greeted = true;
      return 'hello';
    }
    const trait = personality(pet.profile);
    const distance = Math.hypot(cursor.x - pet.x, cursor.y - pet.y);
    const nearby = cursor.x >= 0 && distance > 110 && distance < 620;
    if (trait === 'lazy' && !(nearby && this.progress.points >= 65)) {
      pet.nap();
      return;
    }
    if (nearby && (trait === 'clingy' || trait === 'curious' || this.progress.points >= 65)) {
      const stop = trait === 'clingy' ? 80 : 135;
      pet.steerWalkToward(cursor.x + (cursor.x < pet.x ? stop : -stop), 1.8, cursor.y + 65);
      return trait === 'curious' ? 'curious' : 'idle';
    }
    if (trait === 'proud') pet.facing = cursor.x < pet.x ? 1 : -1;
    if (trait === 'playful') pet.celebrate();
    else pet.stretch();
    return 'idle';
  }
}
