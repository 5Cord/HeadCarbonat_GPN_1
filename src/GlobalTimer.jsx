import React from 'react';
import useGameStore from '../store/gameStore';
import styles from './GlobalTimer.module.css';

const formatTime = (totalSeconds) => {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

export function WaitingTimer() {
  const { timeRemaining, isPaused, currentYear, pendingRefusal } = useGameStore(s => s.globalTimer);
  const next = currentYear === 10 ? 'До завершения игры'
    : !pendingRefusal && [3, 5].includes(currentYear) ? 'До отказа от участков' : 'До следующего года';
  return <strong>{isPaused ? 'Пауза' : next} · {formatTime(timeRemaining)}</strong>;
}

const GlobalTimer = ({
  label = 'Таймер',
  valueOverride,
  subtitleOverride,
  finishedLabel,
  finishedText,
  forceWarning = false,
  forceFinished = false,
  className,
}) => {
  const timeRemaining = useGameStore(s => s.globalTimer.timeRemaining);
  const paused = useGameStore(s => s.globalTimer.isPaused);
  const refusal = useGameStore(s => s.globalTimer.pendingRefusal);
  const currentYear   = useGameStore(s => s.globalTimer.currentYear);

  const isFinished = (forceFinished || timeRemaining <= 0) && !valueOverride;

  const timerCls = () => {
    const extra = className ? ` ${className}` : '';
    if (forceWarning)   return `${styles.timer} ${styles.timerWarning}${extra}`;
    if (isFinished)     return `${styles.timer} ${styles.timerFinished}${extra}`;
    if (timeRemaining <= 30)  return `${styles.timer} ${styles.timerCritical}${extra}`;
    if (timeRemaining <= 120) return `${styles.timer} ${styles.timerWarning}${extra}`;
    if (timeRemaining <= 300) return `${styles.timer} ${styles.timerAlert}${extra}`;
    return `${styles.timer}${extra}`;
  };

  if (isFinished && finishedText) {
    return (
      <div className={timerCls()}>
        <div className={styles.timerLabel}>{finishedLabel ?? label}</div>
        <div className={styles.timerFinishedText}>{finishedText}</div>
      </div>
    );
  }

  const displayValue    = valueOverride ?? formatTime(Math.max(0, timeRemaining));
  const displaySubtitle = paused ? 'Пауза' : subtitleOverride ?? (refusal ? 'Отказ от участков' : `Год ${currentYear}`);

  return (
    <div className={timerCls()}>
      <div className={styles.timerLabel}>{label}</div>
      <div className={styles.timerValue}>{displayValue}</div>
      <div className={styles.timerSubtitle}>{displaySubtitle}</div>
    </div>
  );
};

export default GlobalTimer;
