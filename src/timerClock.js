let clock = null;

export function syncTimerClock(timer, nowMs = performance.now()) {
  if (!timer?.isRunning || timer.isPaused) {
    clock = null;
    return;
  }
  const serverRemainingMs = Number.isFinite(timer.deadlineAtMs)
    && Number.isFinite(timer.serverNowMs)
    ? timer.deadlineAtMs - timer.serverNowMs
    : Number(timer.timeRemaining) * 1000;
  if (!Number.isFinite(serverRemainingMs)) {
    clock = null;
    return;
  }
  clock = {
    year: timer.currentYear,
    phase: timer.phase,
    pendingRefusal: !!timer.pendingRefusal,
    deadlineAtMs: nowMs + Math.max(0, serverRemainingMs),
  };
}

export function projectedTimerSeconds(timer, nowMs = performance.now()) {
  if (!clock || !timer?.isRunning || timer.isPaused
      || clock.year !== timer.currentYear || clock.phase !== timer.phase
      || clock.pendingRefusal !== !!timer.pendingRefusal) return null;
  return Math.max(0, Math.ceil((clock.deadlineAtMs - nowMs) / 1000));
}

export function clearTimerClock() {
  clock = null;
}
