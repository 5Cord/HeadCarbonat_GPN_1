import test from 'node:test';
import assert from 'node:assert/strict';
import { clearTimerClock, projectedTimerSeconds, syncTimerClock } from '../src/timerClock.js';

test('server deadline keeps counting during a lost socket connection', () => {
  const timer = {
    currentYear: 3, phase: 'RESEARCH', isRunning: true, isPaused: false,
    timeRemaining: 10, deadlineAtMs: 110_000, serverNowMs: 100_000,
  };
  syncTimerClock(timer, 5_000);
  assert.equal(projectedTimerSeconds(timer, 5_000), 10);
  assert.equal(projectedTimerSeconds(timer, 9_200), 6);
  assert.equal(projectedTimerSeconds(timer, 17_000), 0);
  assert.equal(projectedTimerSeconds({ ...timer, phase: 'EVENTS' }, 9_200), null);
  clearTimerClock();
});

test('pause and new server state replace the local projection', () => {
  const timer = { currentYear: 4, phase: 'EVENTS', isRunning: true, isPaused: false, timeRemaining: 20 };
  syncTimerClock(timer, 1_000);
  assert.equal(projectedTimerSeconds(timer, 6_000), 15);
  syncTimerClock({ ...timer, isPaused: true }, 6_000);
  assert.equal(projectedTimerSeconds(timer, 6_000), null);
  syncTimerClock({ ...timer, timeRemaining: 8 }, 7_000);
  assert.equal(projectedTimerSeconds(timer, 10_000), 5);
  clearTimerClock();
});
