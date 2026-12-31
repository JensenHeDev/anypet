import assert from 'node:assert/strict';
import test from 'node:test';
import { ReminderScheduler } from '../electron/reminderScheduler';
import { createStarterPets } from '../electron/starterPets';
import { focusCorner, maxFocusMinutes } from '../src/shared/focus';
import { petLimits } from '../src/shared/stageLayout';
import type { AppStatePayload, PetReminderRule } from '../src/shared/types';

const minute = 60_000;
const monday = new Date(2026, 0, 5, 8, 0).getTime();
const interval = (intervalMinutes = 5): PetReminderRule =>
  ({ id: 'interval', enabled: true, kind: 'interval', intervalMinutes, message: '活动一下' });
const daily = (time = '08:00', weekdaysOnly = false): PetReminderRule =>
  ({ id: 'daily', enabled: true, kind: 'daily', weekdaysOnly, time, message: '喝水' });

function fixture(...reminders: PetReminderRule[]) {
  const scheduler = new ReminderScheduler();
  const state: AppStatePayload = {
    pets: createStarterPets(0),
    settings: { reminders, lockedClickThrough: false, soundEnabled: false, groundOffset: 0 },
  };
  const now = { wall: monday, steady: 0 };
  const check = (elapsed = 0, steady = elapsed) => {
    now.wall += elapsed * minute;
    now.steady += steady * minute;
    return scheduler.check(state, now);
  };
  const stow = (hidden = true) => state.pets.forEach(p => { p.active = !hidden; });
  return { scheduler, now, check, state, stow };
}

test('a Pomodoro runs bounded phases from their original deadlines, with play during breaks', () => {
  const { now, check, scheduler } = fixture();
  const plan = { work: 25, rest: 5, rounds: 3 };
  for (const invalid of [null, { ...plan, work: 0 }, { ...plan, rest: 61 }, { ...plan, rounds: 1.5 },
    { ...plan, rounds: 9 }, { ...plan, work: '25' }]) assert.equal(scheduler.startPomodoro(invalid, now), false);
  assert.ok(scheduler.startPomodoro(plan, now));
  check();
  assert.equal(scheduler.focus?.pomodoro?.round, 1);
  assert.match(check(27).bubble!.text, /休息/);
  assert.equal(scheduler.timer?.endsAt, monday + 30 * minute);
  assert.equal(scheduler.focus, undefined);
  assert.equal(scheduler.start(1, false, now), false);
  assert.match(check(3).bubble!.text, /第 2 轮/);
  assert.equal(check().bubble, undefined);
  assert.match(check(31, 0).bubble!.text, /第 3 轮/);
  assert.equal(scheduler.timer?.endsAt, monday + 85 * minute);
  assert.match(check(24).bubble!.text, /番茄钟完成/);
  assert.equal(scheduler.timer, undefined);
  assert.deepEqual(check(), {});
});

test('a stopped or stowed Pomodoro cannot replay missed alarms on restore', () => {
  const { scheduler, check, now, stow, state } = fixture();
  const plan = { work: 1, rest: 1, rounds: 2 };
  assert.ok(scheduler.startPomodoro(plan, now));
  check();
  stow();
  assert.deepEqual(check(1), { delay: minute });
  assert.deepEqual(check(4), {});
  stow(false);
  assert.deepEqual(check(), {});
  assert.ok(scheduler.startPomodoro(plan, now));
  check(1);
  assert.deepEqual(scheduler.check(state, now, true), {});
  assert.deepEqual(check(10), {});
});

test('lock consumes reminders without polling or suppressing the first audible Pomodoro change', () => {
  const { scheduler, state, now, check } = fixture(daily('08:01'), interval(1));
  now.wall += 5000;
  scheduler.startPomodoro({ work: 1, rest: 1, rounds: 2 }, now);
  check();
  const locked = () => scheduler.check(state, now, false, true);
  assert.deepEqual(locked(), { delay: minute });
  now.wall += 55_000;
  now.steady += 55_000;
  assert.deepEqual(locked(), { delay: 5000 });
  assert.equal(check().bubble, undefined, 'no daily replay in the same minute');
  assert.match(check(5 / 60).bubble!.text, /活动一下/);
  now.wall += 59_000;
  now.steady += 59_000;
  state.settings.reminders = [daily('08:02')];
  assert.deepEqual(locked(), { delay: 1000 });
  assert.equal(check().bubble, undefined);
  assert.match(check(1 / 60).bubble!.text, /第 2 轮/);
  assert.deepEqual(scheduler.check(state, now, true, true), {});
});

test('a locked idle stage needs no periodic wake-ups and consumes overdue intervals on unlock', () => {
  const { scheduler, state, now, check } = fixture(interval(1));
  check();
  assert.deepEqual(scheduler.check(state, now, false, true), {});
  now.wall += 10 * minute;
  assert.deepEqual(scheduler.check(state, now, false, true), {});
  assert.equal(check().bubble, undefined);
  assert.equal(check(1).bubble?.text, '活动一下');
});

test('reminders use their selected main pet with an automatic fallback when stowed', () => {
  const rule = interval(1);
  const { check, state } = fixture(rule);
  const [a, b] = state.pets;
  a.active = b.active = true;
  rule.petId = a.id;
  check();
  assert.equal(check(1).bubble?.petId, a.id);
  a.active = false;
  assert.equal(check(1).bubble?.petId, undefined);
  rule.petId = b.id;
  assert.equal(check(1).bubble?.petId, b.id);
});

test('daily targets follow the local calendar across Friday midnight, weekend and Monday', () => {
  const { now, check } = fixture(daily('00:00', true), { ...daily('00:00'), id: 'night', message: '睡觉' });
  now.wall = new Date(2026, 0, 9, 23, 59).getTime();
  assert.equal(check().bubble, undefined);
  assert.equal(check(1).bubble?.text, '睡觉');
  assert.equal(check(1440).bubble?.text, '睡觉');
  assert.equal(check(1440).bubble?.text, '喝水 · 睡觉');
  assert.equal(check().bubble, undefined);
});

test('daily high-water mark survives clock rollback, the same minute, text edits and other settings', () => {
  const rule = daily();
  const { state, check } = fixture(rule);
  assert.equal(check().bubble?.text, '喝水');
  rule.message = '新内容';
  state.settings.bubblesEnabled = false;
  assert.equal(check().bubble, undefined);
  assert.equal(check(-1440, 1).bubble, undefined);
  assert.equal(check(1440).bubble, undefined);
  assert.equal(check(1440).bubble?.text, '新内容');
  rule.time = '08:02';
  assert.equal(check(2).bubble?.text, '新内容');
});

test('settings take effect immediately, disabled/deleted intervals and changed periods start fresh', () => {
  const rule = interval();
  const { state, check } = fixture(rule);
  assert.equal(check().delay, 1000);
  rule.enabled = false;
  assert.deepEqual(check(4), {});
  rule.enabled = true;
  assert.equal(check(1).bubble, undefined);
  rule.intervalMinutes = 2;
  assert.equal(check(1).bubble, undefined);
  assert.equal(check(2).bubble?.text, rule.message);
  state.settings.reminders = [];
  assert.deepEqual(check(5), {});
  state.settings.reminders = [daily('08:13'), rule];
  assert.equal(check().bubble?.text, '喝水');
  assert.equal(check().bubble, undefined);
});

test('a long sleep coalesces elapsed intervals, skips old daily targets and rings only once', () => {
  const { check } = fixture(interval(), daily('08:05'));
  check();
  assert.equal(check(127, 0).bubble?.text, '活动一下');
  assert.equal(check().bubble, undefined);
  assert.equal(check(4.99).bubble, undefined);
  assert.equal(check(0.01).bubble?.text, '活动一下');
});

test('clock rollback cannot extend an interval or a session and elapsed sleep is preserved', () => {
  const { scheduler, now, check } = fixture(interval(25));
  assert.ok(scheduler.start(25, false, now));
  check();
  check(15, 1);
  assert.equal(check(-60, 1).bubble, undefined);
  assert.equal(scheduler.focus?.endsAt, now.wall + 9 * minute);
  assert.equal(check(9).bubble?.text, '活动一下');
  assert.equal(scheduler.focus, undefined);
  assert.equal(check().bubble, undefined);
});

test('correcting a rollback across midnight does not replay an interval or end focus early', () => {
  const { scheduler, now, check } = fixture(daily('00:00'), interval(5));
  now.wall = new Date(2026, 0, 5, 23, 55).getTime();
  scheduler.start(25, false, now);
  check();
  assert.equal(check(5, 0).bubble?.text, '喝水 · 活动一下');
  for (let i = 0; i < 2; i++) {
    assert.equal(check(-60, 0).bubble, undefined);
    assert.equal(scheduler.focus?.endsAt, now.wall + 20 * minute);
    assert.equal(check(60, 0).bubble, undefined);
    assert.equal(scheduler.focus?.endsAt, now.wall + 20 * minute);
  }
  assert.equal(check(4).bubble, undefined);
  assert.equal(check(1).bubble?.text, '活动一下');
  assert.equal(check(15, 0).bubble?.text, '活动一下');
  assert.equal(scheduler.focus, undefined);
  assert.equal(check().bubble, undefined);
});

test('overlapping rules show identical text once and disabling a daily rule preserves its last date', () => {
  const rule = daily('08:05');
  const { check } = fixture(rule, { ...interval(), message: ' 喝水 ' }, { ...daily('08:05'), id: 'also' });
  check();
  assert.equal(check(5).bubble?.text, '喝水');
  rule.enabled = false;
  assert.equal(check().bubble, undefined);
  rule.enabled = true;
  assert.equal(check().bubble, undefined);
  assert.equal(check(1440).bubble?.text, '喝水');
});

test('returning to a previous daily time after a rollback cannot repeat that occurrence', () => {
  const rule = daily('00:00');
  const { now, check, stow } = fixture(rule);
  now.wall = new Date(2026, 0, 6, 0, 0).getTime();
  assert.equal(check().bubble?.text, '喝水');
  stow();
  assert.equal(check(-60, 0).bubble, undefined);
  rule.time = '23:30';
  stow(false);
  assert.equal(check(30).bubble?.text, '喝水', 'the new time has its own occurrence');
  rule.time = '00:00';
  assert.equal(check(30, 0).bubble, undefined, 'the original midnight already rang');
  assert.equal(check(1440).bubble?.text, '喝水');
});

test('suspend after a clock setback still counts sleep while the steady clock is stopped or running', () => {
  for (const steady of [0, 19]) {
    const { scheduler, now, check } = fixture(interval(25));
    scheduler.start(25, false, now);
    check();
    check(-55, 5);
    scheduler.suspend(now);
    assert.equal(check().bubble, undefined, 'queued check just before sleep');
    now.wall += 19 * minute;
    now.steady += steady * minute;
    scheduler.resume(now);
    assert.equal(check().bubble, undefined);
    assert.equal(scheduler.focus?.endsAt, now.wall + minute);
    assert.equal(check(1).bubble?.text, '活动一下');
    assert.equal(scheduler.focus, undefined);
    assert.equal(check(60, 0).bubble, undefined, 'clock correction cannot replay the wake interval');
    scheduler.resume(now);
    assert.equal(check().bubble, undefined);
  }
});

test('sleep longer than the setback still counts when the steady clock stops', () => {
  const { scheduler, now, check } = fixture(interval(25));
  assert.ok(scheduler.start(25, false, now));
  check();
  check(-10, 0);
  scheduler.suspend(now);
  now.wall += 25 * minute;
  scheduler.resume(now);
  assert.equal(check().bubble?.text, '活动一下');
  assert.equal(scheduler.focus, undefined);
  assert.equal(check(10, 0).bubble, undefined, 'correction after wake must not count as another sleep');
});

test('correcting the clock during sleep cannot immediately repeat a midnight interval', () => {
  const { scheduler, now, check } = fixture(daily('00:00'), interval(5));
  now.wall = new Date(2026, 0, 5, 23, 55).getTime();
  assert.ok(scheduler.start(25, false, now));
  check();
  assert.equal(check(5).bubble?.text, '喝水 · 活动一下');
  assert.equal(check(-60, 0).bubble, undefined);
  scheduler.suspend(now);
  now.wall += 61 * minute; // Automatic clock correction plus one minute asleep.
  now.steady += minute;
  assert.equal(check().bubble, undefined, 'a timer can wake first');
  scheduler.resume(now);
  assert.equal(check().bubble, undefined);
  assert.equal(scheduler.focus?.endsAt, now.wall + 19 * minute);
  assert.equal(check(4).bubble?.text, '活动一下');
});

test('no polling without visible pets, no backlog, same-minute daily still on time once', () => {
  const { check, stow } = fixture(interval(1), daily('08:05'));
  check();
  stow();
  assert.deepEqual(check(), {});
  stow(false);
  assert.equal(check(5).bubble?.text, '喝水');
  stow();
  check();
  stow(false);
  assert.equal(check().bubble, undefined);
  assert.equal(check(1).bubble?.text, '活动一下');
});

test('stow, recovery or missing images suppress both completion and overdue intervals', () => {
  for (const reason of ['stow', 'recovery', 'missing']) {
    const { scheduler, now, check, stow, state } = fixture(interval(1));
    assert.ok(scheduler.start(25, false, now));
    check();
    if (reason === 'recovery') scheduler.pause();
    else {
      if (reason === 'stow') stow();
      else state.pets.forEach(p => { p.imageDataUrl = ''; });
      assert.deepEqual(check(5), { delay: 20 * minute });
    }
    assert.equal(check(30, 0).bubble, undefined);
    assert.equal(scheduler.focus, undefined);
    stow(false);
    assert.equal(check().bubble, undefined);
  }
});

test('restoring after a stowed deadline never replays a focus alarm', () => {
  const { scheduler, check, now, stow } = fixture();
  scheduler.start(50, false, now);
  check();
  stow();
  check(1);
  stow(false);
  assert.deepEqual(check(60, 0), {});
  assert.equal(scheduler.focus, undefined);
});

for (const duration of [1, 25, 50, 73, maxFocusMinutes]) {
  test('focus lasts exactly ' + duration + ' minutes including sleep without writing user settings', () => {
    const { scheduler, state, check, now } = fixture();
    const before = structuredClone(state);
    assert.ok(scheduler.start(duration, false, now));
    assert.equal(scheduler.start(25, true, now), false);
    assert.deepEqual(scheduler.focus, { endsAt: monday + duration * minute, muted: false });
    check();
    now.wall += duration * minute - 1;
    assert.deepEqual(check(), { delay: 1 });
    now.wall++;
    assert.equal(check().bubble?.focusComplete, true);
    assert.equal(scheduler.focus, undefined);
    assert.deepEqual(state, before);
    assert.deepEqual(check(), {});
  });
}

test('invalid durations and non-boolean mute values do not start a session', () => {
  const { scheduler, now } = fixture();
  for (const n of [0, -1, 1.5, maxFocusMinutes + 1, '25', Infinity, NaN, null, {}, []]) {
    assert.equal(scheduler.start(n, false, now), false);
  }
  assert.equal(scheduler.start(25, 'false', now), false);
  assert.equal(scheduler.focus, undefined);
});

test('user reminders win over simultaneous or immediately following focus completion', () => {
  const { scheduler, now, state, check } = fixture(interval(), daily('08:05'));
  scheduler.start(5, false, now);
  check();
  state.settings.lockedClickThrough = true;
  state.settings.bubblesEnabled = false;
  assert.equal(check(5).bubble?.text, '活动一下 · 喝水');
  assert.equal(scheduler.focus, undefined);
  assert.equal(check().bubble, undefined);

  const late = fixture(daily('08:05'));
  late.now.wall += 6000;
  late.scheduler.start(5, false, late.now);
  late.check();
  assert.equal(late.check(4.9).bubble?.text, '喝水');
  assert.equal(late.check(0.1).bubble, undefined);
  assert.equal(late.scheduler.focus, undefined);
});

test('muted occurrences are consumed even on early stop, and the next session defaults to normal', () => {
  const { scheduler, now, check, state } = fixture(interval(1), daily('08:01'));
  assert.ok(scheduler.start(25, true, now));
  check();
  now.wall += minute;
  assert.equal(scheduler.check(state, now, true).bubble, undefined);
  assert.equal(scheduler.focus, undefined);
  assert.equal(check().bubble, undefined);
  assert.ok(scheduler.start(25, false, now));
  assert.equal(check(1).bubble?.text, '活动一下');
});

test('resume in the minute straddling a muted deadline respects the target instant', () => {
  const before = fixture(daily('08:05'));
  before.now.wall += 30_000;
  before.scheduler.start(5, true, before.now);
  before.check();
  assert.equal(before.check(5.1, 0).bubble, undefined);
  assert.equal(before.check().bubble, undefined);
  const exact = fixture(daily('08:05'));
  exact.scheduler.start(5, true, exact.now);
  exact.check();
  assert.equal(exact.check(5.1, 0).bubble?.text, '喝水');
});

test('sleep across a muted session cannot resurrect earlier missed ticks', () => {
  const { scheduler, now, check } = fixture(interval());
  scheduler.start(25, true, now);
  check();
  assert.equal(check(30, 0).bubble, undefined);
  assert.equal(scheduler.focus, undefined);
  assert.equal(check(5).bubble?.text, '活动一下');
});

test('invalid rules are ignored, duplicate IDs do not double ring', () => {
  const { check } = fixture({ ...daily(), message: null! }, daily('24:30'),
    { ...interval(), intervalMinutes: Infinity }, daily(), daily());
  assert.equal(check().bubble?.text, '喝水');
});

test('the whole group stays in the bottom right of the effective area, even at minimum width', () => {
  const sizes = [{ width: 180, height: 150 }, { width: 65, height: 120 }, { width: 100, height: 90 }];
  for (const width of [196, 260, 1536]) {
    const points = focusCorner({ width, height: 200 }, sizes);
    points.forEach(({ x, y }, i) => {
      const { side, bottom } = petLimits(width, 200, sizes[i]);
      assert.ok(x >= side && x <= width - side);
      assert.equal(y, bottom);
      if (width === 1536) assert.ok(x > width * 0.7);
    });
  }
});
