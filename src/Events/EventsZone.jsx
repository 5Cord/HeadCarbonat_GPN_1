// EventsZone.jsx — таймер читается из globalTimer store, локального setInterval нет
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { generateEventLine, CARD_TYPES, RISK_CARDS, OPPORTUNITY_QUESTIONS, RANDOM_CARDS, loadEventPool } from './Eventsdata.js';
import useGameStore from '../../store/gameStore';
import GlobalTimer, { WaitingTimer } from '../GlobalTimer';
import styles from './EventsZone.module.css';
import BudgetBar from '../Budgetbar.jsx';
import { getSocket } from '../apiHelpers';
import EventsZoneTour from './Eventszonetour';
import { getDisplayCellRef } from '../RegionMap/regionMapRotation';

// Вернуть анимации зоны событий можно одним переключателем.
const EVENT_ANIMATIONS_ENABLED = false;

// Ищем по id в пуле: card.data.image из localStorage может устареть.
const _poolByType = {
  [CARD_TYPES.RISK]: RISK_CARDS,
  [CARD_TYPES.OPPORTUNITY]: OPPORTUNITY_QUESTIONS,
  [CARD_TYPES.RANDOM]: RANDOM_CARDS,
};
const _poolItem = (card) => _poolByType[card?.type]?.find(c => c.id === card?.data?.id) ?? null;
const resolveCardImage = (card) => _poolItem(card)?.image ?? card?.data?.image ?? null;
const resolveOptionImages = (card) => _poolItem(card)?.optionImages ?? card?.data?.optionImages ?? null;
const selectCountOf = (card) => card?.data?.selectCount || 1;
// Ключ внутри ЛУ зависит только от позиции карточки. Старые сохранения с ключом «линия-позиция» читаются при восстановлении.
const cardStateKey = cardIndex => String(cardIndex);
const readCardState = (revealed, cardIndex) => revealed?.[cardStateKey(cardIndex)]
  ?? revealed?.[Object.keys(revealed || {}).find(key => key.endsWith(`-${cardIndex}`))];
const riskTotals = cards => (cards || []).reduce((totals, card) => {
  if (card.type !== CARD_TYPES.RISK) return totals;
  const value = Number(card.data?.effect?.value) || 0;
  if (card.data?.effect?.type === 'points') totals.points += value;
  if (card.data?.effect?.type === 'money') totals.money += value;
  return totals;
}, { points: 0, money: 0 });

const RISK_BACK_IMG = new URL('../assets/cards/card_back/risk.jpg', import.meta.url).href;
const POSSIBILITY_BACK_IMG = new URL('../assets/cards/card_back/possibility.jpg', import.meta.url).href;
const RANDOM_BACK_IMG = new URL('../assets/cards/card_back/random.jpg', import.meta.url).href;

const CardImage = ({ src, alt = '123', className = '' }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return <img src={src} alt={alt} decoding="async" className={`${styles.cardImage} ${className}`} onError={() => setFailed(true)} />;
};

const fmtEffect = (effect) => {
  if (!effect) return '';
  if (effect.type === 'points') return (effect.value > 0 ? '+' : '') + effect.value + ' очков';
  if (effect.type === 'money') return (effect.value > 0 ? '+' : '') + effect.value + ' млн';
  if (effect.type === 'cancel') return '✦ Отмена риска';
  return '';
};

const effectIsPositive = (effect) => {
  if (!effect) return null;
  if (effect.type === 'cancel') return true;
  return effect.value > 0;
};

// Компонент модалки подтверждения пропуска
const SkipConfirmModal = ({ lineName, stats, onConfirm, onCancel }) => {
  return (
    <div className={styles.modalOverlay} onClick={onCancel}>
      <div className={styles.skipConfirmModal} onClick={e => e.stopPropagation()}>
        <div className={styles.skipConfirmIcon}></div>
        <div className={styles.skipConfirmContent}>
          <h3 className={styles.skipConfirmTitle}>Пропустить линию событий?</h3>
          <p className={styles.skipConfirmLine}>{lineName}</p>

          <div className={styles.skipConfirmStats}>
            <div className={styles.skipStatRow}>
              <span className={styles.skipStatLabel}>Текущий счёт:</span>
              <span className={styles.skipStatValue}>{stats.score} очков</span>
            </div>
            <div className={styles.skipStatRow}>
              <span className={styles.skipStatLabel}>Правильных ответов:</span>
              <span className={styles.skipStatValue}>{stats.correct}</span>
            </div>
            <div className={styles.skipStatRow}>
              <span className={styles.skipStatLabel}>Неправильных ответов:</span>
              <span className={styles.skipStatValue}>{stats.wrong}</span>
            </div>
            {stats.moneyDelta !== 0 && (
              <div className={styles.skipStatRow}>
                <span className={styles.skipStatLabel}>Изменение бюджета:</span>
                <span className={styles.skipStatValue} style={{ color: stats.moneyDelta > 0 ? '#4ade80' : '#f87171' }}>
                  {stats.moneyDelta > 0 ? '+' : ''}{stats.moneyDelta} млн
                </span>
              </div>
            )}
          </div>

          <div className={styles.skipConfirmWarning}>
            <span></span>
            <span>Неотвеченные карточки будут пропущены без начисления очков</span>
          </div>

          <div className={styles.skipConfirmActions}>
            <button className={styles.skipConfirmCancel} onClick={onCancel}>
              Отмена
            </button>
            <button className={styles.skipConfirmConfirm} onClick={onConfirm}>
              Подтвердить пропуск
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const EventsZone = ({ onComplete, onBack, onMenu }) => {
  const {
    gridCells, research, events, player, fieldWork, connectionStatus,
    saveEventLine, revealEventCard, updateEventLineScore,
    skipEventLine, completeEvents, updateEventMoneySpent,
    pauseGlobalTimer, resumeGlobalTimer, setGlobalPhase, licenseUnits,
    resetEventCardsForNewYear, applyYearTransitionForAllLUs, advanceToNextYear,
    setNavigateToRefusal, addUsedEventCardIds, addUsedEventTopics, setEventUI,
  } = useGameStore();
  const displayCellRef = ref => getDisplayCellRef(ref, player.sessionConfig?.regionMapRotation);

  const globalYear = useGameStore(s => s.game.currentYear);
  const timeRemaining = useGameStore(s => s.globalTimer.timeRemaining);
  const sessionUsedCardIds = useGameStore(s => s.events.sessionUsedCardIds);
  const sessionUsedTopics = useGameStore(s => s.events.sessionUsedTopics || {});
  const isLastYear = globalYear >= 10;

  const eventUI = events.ui?.year === globalYear ? events.ui : {};
  const selectedAnswers = eventUI.selectedAnswers || [];
  const cancelSource = eventUI.cancelSource || null;
  const cancelPickMode = !!cancelSource;
  const [skipConfirmData, setSkipConfirmData] = useState(null);
  const flippedCards = new Set(eventUI.flippedCards || []);
  const flipCard = (key) => setEventUI({ flippedCards: [...flippedCards, key] });
  const setSelectedAnswers = (answers) => setEventUI({ selectedAnswers: answers });
  const setSelectedCard = (selection) => setEventUI({
    openCard: selection ? { luId: selection.luId, cardIndex: selection.cardIndex } : null,
  });

  const [showYearEndModal, setShowYearEndModal] = useState(false);
  const [enteredAt] = useState(() => Date.now());
  const [waiting, setWaiting] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  // lineStatsRef — трекер ответов/денег по каждому ЛУ за текущий вызов компонента
  // Добавлено поле cardAnswers — массив детальных ответов для передачи на сервер
  const lineStatsRef = useRef({});
  const opportunityCardRefs = useRef(new Map());

  const ownedLUs = Object.values(gridCells.owned).map(cell => ({
    id: cell.cellRef, cellRef: cell.cellRef,
    name: cell.name?.replace(cell.cellRef, displayCellRef(cell.cellRef)) || `Участок ${displayCellRef(cell.cellRef)}`,
  }));
  const ownedLURefs = ownedLUs.map(lu => lu.cellRef).join('|');

  const activeLUId = eventUI.activeLUId || eventUI.openCard?.luId || ownedLUs[0]?.cellRef || null;
  const setActiveLUId = (luId) => setEventUI({ activeLUId: luId });
  const activeLU = ownedLUs.find(l => l.cellRef === activeLUId) || ownedLUs[0] || null;

  // Инициализируем трекер для каждого ЛУ
  useEffect(() => {
    ownedLUs.forEach(lu => {
      if (!lineStatsRef.current[lu.cellRef]) {
        lineStatsRef.current[lu.cellRef] = {
          correct: 0, wrong: 0, moneyDelta: 0,
          cardAnswers: [], // детальные ответы на карточки
          _saved: false,
        };
      }
    });
  }, [ownedLUs.length]);

  useEffect(() => {
    setGlobalPhase('EVENTS');
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onYearAdvanced = ({ year }) => {
      setWaiting(false);
      resetEventCardsForNewYear(year);
      applyYearTransitionForAllLUs(year - 1);
      onComplete();
    };

    const onReadyStatus = ({ readyCount: rc, totalCount: tc }) => {
      setReadyCount(rc);
      setTotalCount(tc);
    };

    const onGameOver = () => {
      setWaiting(false);
      onComplete();
    };

    socket.on('year:advanced', onYearAdvanced);
    socket.on('year:ready_status', onReadyStatus);
    socket.on('game:over', onGameOver);

    return () => {
      socket.off('year:advanced', onYearAdvanced);
      socket.off('year:ready_status', onReadyStatus);
      socket.off('game:over', onGameOver);
    };
  }, []);

  useEffect(() => {
    if (player.sessionId) return;
    if (timeRemaining > 0) return;
    if (showYearEndModal || waiting) return;
    if ([3, 5].includes(globalYear)) { setNavigateToRefusal(true); return; }
    setShowYearEndModal(true);
  }, [timeRemaining]);

  const hasResearchForLU = (luId) => {
    const luResearch = research.progressByLU[luId];
    const currentYearWorks = luResearch?.purchasedWorksByYear?.[globalYear] || [];
    return currentYearWorks.length > 0;
  };

  const [poolReady, setPoolReady] = useState(false);
  const [poolError, setPoolError] = useState(false);
  const loadPool = useCallback(() => {
    setPoolError(false);
    setPoolReady(false);
    loadEventPool().then(ok => {
      setPoolReady(ok);
      setPoolError(!ok);
    });
  }, []);
  useEffect(() => {
    if (player.sessionId && connectionStatus !== 'connected') return;
    loadPool();
  }, [player.sessionId, connectionStatus, loadPool]);

  const [answerPending, setAnswerPending] = useState(false);
  const [answerError, setAnswerError] = useState('');
  const [answerFeedback, setAnswerFeedback] = useState(null);
  const [settledCardKey, setSettledCardKey] = useState(null);
  const answerRequestRef = useRef(false);

  useEffect(() => {
    if (!answerFeedback) return;
    const timer = setTimeout(() => setAnswerFeedback(null), answerFeedback.correct ? 1400 : 700);
    return () => clearTimeout(timer);
  }, [answerFeedback]);

  useEffect(() => {
    if (!poolReady || (player.sessionId && connectionStatus !== 'connected')) return;
    // sessionUsedCardIds — авторитетный список всех карточек, уже выданных команде за сессию.
    // Он накапливается и не сбрасывается при смене года.
    const excludeIds = new Set(sessionUsedCardIds || []);

    // Risk: дедупликация в рамках текущего года (risk-карты не накапливаются между годами)
    ownedLUs.forEach((lu) => {
      const existing = events.linesByLU[lu.id];
      if (existing && existing.year === globalYear) {
        (existing.cards || []).forEach(c => {
          if (c.type === CARD_TYPES.RISK && c.data?.id) excludeIds.add(c.data.id);
        });
      }
    });

    const newSessionIds = [];

    ownedLUs.forEach((lu) => {
      const hasResearch = hasResearchForLU(lu.id);
      const existingLine = events.linesByLU[lu.id];
      const sameYearLine = existingLine?.year === globalYear;
      if (sameYearLine && !hasResearch) return;

      if (hasResearch) {
        const luResearch = research.progressByLU[lu.id];
        let avgSuccess = 0;
        const yearRates = luResearch?.successRatesByYear?.[globalYear] || luResearch?.successRates || {};
        const rates = Object.values(yearRates);
        if (rates.length > 0) avgSuccess = rates.reduce((s, r) => s + r, 0) / rates.length;

        const expectedQuestions = avgSuccess >= 60 ? 3 : avgSuccess >= 40 ? 2 : avgSuccess >= 20 ? 1 : 0;
        const existingQuestions = sameYearLine
          ? (existingLine.cards || []).filter(card => card.type === CARD_TYPES.OPPORTUNITY) : [];
        const hasInteracted = Object.values(events.revealedCards?.[lu.id] || {})
          .some(card => card?.revealed) || (events.skippedLines?.[lu.id] || []).length > 0
          || events.ui?.openCard?.luId === lu.id;
        const repairEmptyLine = sameYearLine && existingLine.hasResearch
          && !existingLine.cards?.length && !hasInteracted;
        const repairQuestions = sameYearLine && existingLine.hasResearch
          && existingQuestions.length < expectedQuestions && !hasInteracted;
        if (sameYearLine && existingLine.hasResearch && !repairQuestions && !repairEmptyLine) return;

        const generatedCards = generateEventLine(avgSuccess, excludeIds, player.experienceLevel, sessionUsedTopics);
        if (!generatedCards.length) return;
        if (repairQuestions && !repairEmptyLine) {
          const addedQuestions = generatedCards.filter(card => card.type === CARD_TYPES.OPPORTUNITY
            && !existingQuestions.some(previous => previous.data?.id === card.data?.id))
            .slice(0, expectedQuestions - existingQuestions.length);
          if (!addedQuestions.length) return;

          const finalQuestions = [...existingQuestions, ...addedQuestions];
          const randomCard = (existingLine.cards || []).find(card => card.type === CARD_TYPES.RANDOM);
          const riskCount = Math.max(0, 6 - finalQuestions.length - (randomCard ? 1 : 0));
          const retainedRisks = (existingLine.cards || [])
            .filter(card => card.type === CARD_TYPES.RISK).slice(0, riskCount);
          const cards = [...finalQuestions, ...retainedRisks, ...(randomCard ? [randomCard] : [])]
            .map((card, position) => ({ ...card, position }));
          const before = riskTotals(existingLine.cards);
          const after = riskTotals(cards);
          const pointsChange = after.points - before.points;
          const moneyChange = after.money - before.money;
          if (lineStatsRef.current[lu.id]) {
            lineStatsRef.current[lu.id].moneyDelta += moneyChange;
            lineStatsRef.current[lu.id]._saved = false;
          }
          useGameStore.setState(state => ({
            events: {
              ...state.events,
              linesByLU: {
                ...state.events.linesByLU,
                [lu.id]: { ...existingLine, cards, successRate: Math.round(avgSuccess) },
              },
              lineScores: {
                ...state.events.lineScores,
                [lu.id]: (state.events.lineScores[lu.id] || 0) + pointsChange,
              },
              totalMoneySpent: Math.max(0, (state.events.totalMoneySpent || 0)
                + Math.max(0, -after.money) - Math.max(0, -before.money)),
            },
            player: { ...state.player, budget: state.player.budget + moneyChange },
          }));
          const topics = {};
          addedQuestions.forEach(card => {
            excludeIds.add(card.data.id);
            newSessionIds.push(card.data.id);
            if (card.data.topic) topics[card.data.topic] = (topics[card.data.topic] || 0) + 1;
          });
          if (Object.keys(topics).length) addUsedEventTopics(topics);
          return;
        }
        // Добавляем новые ID в локальный excludeIds (для кросс-ЛУ дедупликации в этом запуске)
        // и в newSessionIds для сохранения в store
        const newTopicCounts = {};
        generatedCards.forEach(c => {
          if (c.data?.id) {
            excludeIds.add(c.data.id);
            newSessionIds.push(c.data.id);
          }
          if (c.type === CARD_TYPES.OPPORTUNITY && c.data?.topic) {
            newTopicCounts[c.data.topic] = (newTopicCounts[c.data.topic] || 0) + 1;
          }
        });
        if (Object.keys(newTopicCounts).length > 0) {
          addUsedEventTopics(newTopicCounts);
        }

        const lineData = {
          luId: lu.id, luName: lu.name, year: globalYear,
          cards: generatedCards,
          successRate: Math.round(avgSuccess),
          generatedAt: Date.now(), hasResearch: true,
        };

        let riskPointsTotal = 0;
        let riskMoneyTotal = 0;
        lineData.cards.forEach(c => {
          if (c.type === CARD_TYPES.RISK) {
            const effect = c.data.effect;
            if (!effect) return;
            if (effect.type === 'points') riskPointsTotal += effect.value;
            if (effect.type === 'money') riskMoneyTotal += effect.value;
          }
        });

        if (!lineStatsRef.current[lu.id]) {
          lineStatsRef.current[lu.id] = { correct: 0, wrong: 0, moneyDelta: 0, cardAnswers: [], _saved: false };
        }
        if (riskMoneyTotal !== 0) {
          lineStatsRef.current[lu.id].moneyDelta += riskMoneyTotal;
        }

        useGameStore.setState(state => {
          const newState = { events: { ...state.events } };
          if (riskPointsTotal !== 0) {
            newState.events = {
              ...newState.events,
              lineScores: { ...state.events.lineScores, [lu.id]: riskPointsTotal },
            };
          }
          if (riskMoneyTotal !== 0) {
            if (riskMoneyTotal < 0) {
              newState.events = {
                ...newState.events,
                totalMoneySpent: (state.events.totalMoneySpent || 0) + Math.abs(riskMoneyTotal),
              };
            }
            return { ...newState, player: { ...state.player, budget: state.player.budget + riskMoneyTotal } };
          }
          return newState;
        });

        saveEventLine(lu.id, lineData);
      } else {
        saveEventLine(lu.id, {
          luId: lu.id, luName: lu.name, year: globalYear,
          cards: [], successRate: 0, generatedAt: Date.now(), hasResearch: false,
        });
      }
    });

    if (newSessionIds.length > 0) {
      addUsedEventCardIds(newSessionIds);
    }
  }, [ownedLURefs, research.progressByLU, events.linesByLU, globalYear, poolReady, player.sessionId, connectionStatus]);

  const eventLines = ownedLUs.map(lu => {
    const lineData = events.linesByLU[lu.id] || {
      luId: lu.id, luName: lu.name, year: globalYear,
      cards: [], successRate: 0, hasResearch: hasResearchForLU(lu.id),
    };
    return { ...lineData, lineIndex: ownedLUs.findIndex(l => l.id === lu.id) };
  });

  const playableLines = eventLines.filter(line => line.hasResearch);
  const nonResearchLines = eventLines.filter(line => !line.hasResearch);
  const openLineIndex = playableLines.findIndex(line => line.luId === eventUI.openCard?.luId);
  const openLine = playableLines[openLineIndex];
  const openCard = openLine?.cards?.[eventUI.openCard?.cardIndex];
  const openCardKey = cardStateKey(eventUI.openCard?.cardIndex);
  const selectedCard = openCard && !readCardState(events.revealedCards[openLine.luId], eventUI.openCard.cardIndex)?.revealed
    && !(events.skippedLines[openLine.luId] || []).length
    ? { lineIndex: openLineIndex, cardIndex: eventUI.openCard.cardIndex,
      card: openCard, cardKey: openCardKey, luId: openLine.luId }
    : null;
  const hasSelectedCard = !!selectedCard;

  useEffect(() => {
    if (hasSelectedCard || cancelPickMode) pauseGlobalTimer();
    else resumeGlobalTimer();
  }, [hasSelectedCard, cancelPickMode, pauseGlobalTimer, resumeGlobalTimer]);
  const activeLine = activeLU ? playableLines.find(l => l.luId === activeLU.cellRef) || null : null;
  const activeLineIndex = activeLine ? playableLines.findIndex(l => l.luId === activeLine.luId) : -1;

  const isLineComplete = (lineIndex) => {
    const line = playableLines[lineIndex];
    if (!line) return true;
    if ((events.skippedLines[line.luId] || []).length > 0) return true;
    if (!poolReady || !line.cards?.length) return false;
    const rev = events.revealedCards[line.luId] || {};
    return line.cards.every((card, ci) => {
      if (card.type === CARD_TYPES.RISK) return true;
      if (card.type === CARD_TYPES.RANDOM) return true;
      return readCardState(rev, ci)?.revealed;
    });
  };

  const isLineSkipped = (li) => (events.skippedLines[playableLines[li]?.luId] || []).length > 0;
  const getLineScore = (li) => events.lineScores[playableLines[li]?.luId] || 0;

  const getLUStatus = (luId) => {
    const line = eventLines.find(l => l.luId === luId);
    if (!line?.hasResearch) return 'noResearch';
    const li = playableLines.findIndex(l => l.luId === luId);
    if (li === -1) return 'noResearch';
    if (isLineSkipped(li)) return 'skipped';
    if (isLineComplete(li)) return 'done';
    return 'ready';
  };

  const canCompleteStage = () => {
    if (playableLines.length > 0) return playableLines.every((_, i) => isLineComplete(i));
    return nonResearchLines.length > 0 || eventLines.length === 0;
  };

  // ── Сохранение линии на сервер (с детальными ответами) ────────────────────
  const getCardStates = (luId) => {
    const currentEvents = useGameStore.getState().events;
    const cards = currentEvents.linesByLU?.[luId]?.cards || [];
    const revealed = currentEvents.revealedCards?.[luId] || {};
    return cards.map((_, index) => readCardState(revealed, index) || null);
  };

  const getCardAnswers = (luId, markUnansweredSkipped = false) => {
    const currentEvents = useGameStore.getState().events;
    const cards = currentEvents.linesByLU?.[luId]?.cards || [];
    const revealed = currentEvents.revealedCards?.[luId] || {};
    return cards.flatMap((card, cardIndex) => {
      if (card.type !== CARD_TYPES.OPPORTUNITY) return [];
      const state = readCardState(revealed, cardIndex);
      if (!state?.revealed && !markUnansweredSkipped) return [];
      return [{
        cardIndex,
        cardType: 'opportunity',
        questionId: card.data?.id,
        question: card.data?.question || '',
        options: card.data?.options || [],
        selectedAnswers: state?.selectedAnswers || [],
        isCorrect: !!state?.correct,
        points: state?.points || 0,
        skipped: !state?.revealed || !!state?.skipped || !state?.selectedAnswers?.length,
        topic: card.data?.topic || '',
      }];
    });
  };

  const getLineStats = (luId) => {
    const currentEvents = useGameStore.getState().events;
    const cards = currentEvents.linesByLU?.[luId]?.cards || [];
    const revealed = currentEvents.revealedCards?.[luId] || {};
    return cards.reduce((stats, card, cardIndex) => {
      const state = readCardState(revealed, cardIndex);
      if (card.type === CARD_TYPES.RISK && !state?.cancelled && card.data?.effect?.type === 'money') {
        stats.moneyDelta += Number(card.data.effect.value) || 0;
      }
      if (card.type === CARD_TYPES.RANDOM && state?.played) stats.moneyDelta += Number(state.money) || 0;
      if (card.type === CARD_TYPES.OPPORTUNITY && state?.revealed && !state?.skipped && state?.selectedAnswers?.length) {
        if (state.correct) stats.correct += 1;
        else stats.wrong += 1;
      }
      return stats;
    }, { correct: 0, wrong: 0, moneyDelta: 0 });
  };

  const saveLineToServer = (luId, options = {}) => {
    const socket = getSocket();
    if (!socket?.connected || !player.sessionId) return;

    const stats = getLineStats(luId);
    const score = useGameStore.getState().events.lineScores?.[luId] ?? 0;
    const currentBudget = useGameStore.getState().player.budget;

    socket.emit('events:save', {
      luId,
      year: globalYear,
      data: {
        score,
        moneyDelta: stats.moneyDelta,
        correctAnswers: stats.correct,
        wrongAnswers: stats.wrong,
        budgetAfter: currentBudget,
        line: useGameStore.getState().events.linesByLU[luId] || {},
        completed: options.completed || false,
        skipped: options.skipped || false,
        // Детальные ответы для AdminPanel
        cardAnswers: getCardAnswers(luId, options.skipped),
        cardStates: getCardStates(luId),
      },
    }, (res) => {
      if (!res?.ok) console.warn('events:save failed:', res?.error);
    });
  };

  useEffect(() => {
    if (connectionStatus !== 'connected' || !poolReady) return;
    const timer = setTimeout(() => {
      playableLines.forEach((line, li) => {
        if (!line.cards?.length) return;
        const skipped = isLineSkipped(li);
        saveLineToServer(line.luId, { completed: !skipped && isLineComplete(li), skipped });
      });
    }, 100);
    return () => clearTimeout(timer);
  }, [events.linesByLU, events.revealedCards, events.lineScores, events.skippedLines, connectionStatus, poolReady]);

  const handleCardClick = (lineIndex, cardIndex, card) => {
    const line = playableLines[lineIndex];
    if (!line) return;
    if (card.type === CARD_TYPES.RISK) {
      if (cancelPickMode && cancelSource) handleCancelRisk(lineIndex, cardIndex, card);
      return;
    }
    const cardKey = cardStateKey(cardIndex);
    const luId = line.luId;
    const rev = events.revealedCards[luId] || {};
    if (readCardState(rev, cardIndex)?.revealed) return;
    if ((events.skippedLines[luId] || []).length > 0) return;
    setSettledCardKey(null);
    setSelectedCard({ lineIndex, cardIndex, card, cardKey, luId });
    setSelectedAnswers([]);
    setAnswerError('');
  };

  // Обработка выбора варианта ответа (с ограничением по количеству)
  const handleSelectAnswer = (answerIndex) => {
    if (!selectedCard || selectedCard.card.type !== CARD_TYPES.OPPORTUNITY) return;

    const maxSelections = selectCountOf(selectedCard.card);

    if (selectedAnswers.includes(answerIndex)) {
      setSelectedAnswers(selectedAnswers.filter(idx => idx !== answerIndex));
    } else {
      if (selectedAnswers.length < maxSelections) {
        setSelectedAnswers([...selectedAnswers, answerIndex]);
      }
    }
  };

  // ── Подтверждение ответа: проверяет сервер ──────────────────────────────
  const checkAnswerOnServer = (questionId, selected) => new Promise((resolve) => {
    const socket = getSocket();
    if (!socket?.connected) return resolve(null);
    socket.timeout(10000).emit('events:answer', { questionId, selected }, (err, res) => {
      resolve(!err && res?.ok ? res : null);
    });
  });

  const handleConfirmAnswer = async () => {
    if (!selectedCard || selectedCard.card.type !== CARD_TYPES.OPPORTUNITY || answerPending || answerRequestRef.current) return;

    const { cardKey, card, luId, cardIndex } = selectedCard;
    if (selectedAnswers.length !== selectCountOf(card)) return;

    answerRequestRef.current = true;
    setAnswerPending(true);
    setAnswerError('');
    const result = await checkAnswerOnServer(card.data.id, [...selectedAnswers]);
    answerRequestRef.current = false;
    setAnswerPending(false);
    if (!result) {
      setAnswerError('Не удалось проверить ответ: нет связи с сервером. Попробуйте ещё раз.');
      return;
    }
    const currentState = useGameStore.getState();
    if (currentState.game.currentYear !== globalYear || readCardState(currentState.events.revealedCards?.[luId], cardIndex)?.revealed) return;

    const { isCorrect, points: pts } = result;

    if (!lineStatsRef.current[luId]) {
      lineStatsRef.current[luId] = { correct: 0, wrong: 0, moneyDelta: 0, cardAnswers: [], _saved: false };
    }
    lineStatsRef.current[luId]._saved = false;
    if (isCorrect) lineStatsRef.current[luId].correct += 1;
    else lineStatsRef.current[luId].wrong += 1;

    // ── Детальная запись ответа ───────────────────────────────────────────
    lineStatsRef.current[luId].cardAnswers.push({
      cardIndex,
      cardType: 'opportunity',
      questionId: card.data.id,
      question: card.data.question || '',
      options: card.data.options || [],
      selectedAnswers: [...selectedAnswers],
      isCorrect,
      points: pts,
      skipped: false,
      topic: card.data.topic || '',
    });

    const cardRect = opportunityCardRefs.current.get(`${luId}-${cardIndex}`)?.getBoundingClientRect();
    revealEventCard(luId, cardKey, { revealed: true, correct: isCorrect, points: pts, selectedAnswers: [...selectedAnswers] });
    updateEventLineScore(luId, pts);
    setAnswerFeedback({
      luId, cardIndex, correct: isCorrect, points: pts,
      x: cardRect ? cardRect.left + cardRect.width / 2 : window.innerWidth / 2,
      y: cardRect ? cardRect.top + cardRect.height / 2 : window.innerHeight / 2,
    });
    setSelectedCard(null);
    setSelectedAnswers([]);
  };

  const handlePlayRandom = () => {
    if (!selectedCard || selectedCard.card.type !== CARD_TYPES.RANDOM) return;
    const { cardKey, card, luId } = selectedCard;
    const effect = card.data.effect
      || (typeof card.data.points === 'number' ? { type: 'points', value: card.data.points } : { type: 'points', value: 0 });

    if (effect.type === 'cancel') {
      revealEventCard(luId, cardKey, { revealed: true, played: true, points: 0 });
      setEventUI({ openCard: null, cancelSource: { cardKey, luId } });
      return;
    }

    if (!lineStatsRef.current[luId]) {
      lineStatsRef.current[luId] = { correct: 0, wrong: 0, moneyDelta: 0, cardAnswers: [], _saved: false };
    }
    lineStatsRef.current[luId]._saved = false;

    if (effect.type === 'points') {
      revealEventCard(luId, cardKey, { revealed: true, played: true, points: effect.value });
      updateEventLineScore(luId, effect.value);
    }

    if (effect.type === 'money') {
      revealEventCard(luId, cardKey, { revealed: true, played: true, money: effect.value });
      useGameStore.setState(st => ({ player: { ...st.player, budget: st.player.budget + effect.value } }));
      updateEventMoneySpent(effect.value);
      lineStatsRef.current[luId].moneyDelta += effect.value;
    }

    setSelectedCard(null);
  };

  const handleCancelRisk = (lineIndex, cardIndex, card) => {
    if (!cancelSource) return;
    if (playableLines[lineIndex]?.luId !== cancelSource.luId) return;
    const luId = cancelSource.luId;
    const cardKey = cardStateKey(cardIndex);
    const effect = card.data.effect;

    if (!lineStatsRef.current[luId]) {
      lineStatsRef.current[luId] = { correct: 0, wrong: 0, moneyDelta: 0, cardAnswers: [], _saved: false };
    }
    lineStatsRef.current[luId]._saved = false;

    if (effect?.type === 'points' && effect.value < 0) {
      updateEventLineScore(luId, -effect.value);
      useGameStore.setState(st => ({
        events: {
          ...st.events,
          revealedCards: {
            ...st.events.revealedCards,
            [luId]: {
              ...(st.events.revealedCards[luId] || {}),
              [cardKey]: { revealed: true, cancelled: true, points: 0 },
            },
          },
        },
      }));
    } else if (effect?.type === 'money' && effect.value < 0) {
      useGameStore.setState(st => ({
        player: { ...st.player, budget: st.player.budget - effect.value },
        events: {
          ...st.events,
          revealedCards: {
            ...st.events.revealedCards,
            [luId]: {
              ...(st.events.revealedCards[luId] || {}),
              [cardKey]: { revealed: true, cancelled: true, money: 0 },
            },
          },
        },
      }));
      lineStatsRef.current[luId].moneyDelta -= effect.value;
    }

    setEventUI({ cancelSource: null });
  };

  const handleSkipLine = (lineIndex) => {
    const line = playableLines[lineIndex];
    if (!poolReady || !line?.cards?.length) return;

    const currentStats = getLineStats(line.luId);
    const currentScore = events.lineScores?.[line.luId] || 0;

    setSkipConfirmData({
      lineIndex,
      line,
      stats: {
        score: currentScore,
        correct: currentStats.correct,
        wrong: currentStats.wrong,
        moneyDelta: currentStats.moneyDelta,
      }
    });
  };

  const confirmSkipLine = () => {
    if (!skipConfirmData) return;

    const { line, stats } = skipConfirmData;

    // Помечаем все ещё не открытые карточки-вопросы как пропущенные в детальных ответах
    if (!lineStatsRef.current[line.luId]) {
      lineStatsRef.current[line.luId] = { correct: 0, wrong: 0, moneyDelta: 0, cardAnswers: [], _saved: false };
    }
    const lineData = events.linesByLU[line.luId];
    if (lineData?.cards) {
      const rev = events.revealedCards[line.luId] || {};
      lineData.cards.forEach((card, ci) => {
        if (card.type !== CARD_TYPES.OPPORTUNITY) return;
        if (readCardState(rev, ci)?.revealed) return; // уже отвечено — не дублируем
        lineStatsRef.current[line.luId].cardAnswers.push({
          cardIndex: ci,
          cardType: 'opportunity',
          questionId: card.data?.id,
          question: card.data?.question || '',
          options: card.data?.options || [],
          selectedAnswers: [],
          isCorrect: false,
          points: 0,
          skipped: true,
          topic: card.data?.topic || '',
        });
      });
    }

    const socket = getSocket();
    if (socket?.connected && player.sessionId) {
      socket.emit('events:save', {
        luId: line.luId,
        year: globalYear,
        data: {
          score: stats.score,
          moneyDelta: stats.moneyDelta,
          correctAnswers: stats.correct,
          wrongAnswers: stats.wrong,
          budgetAfter: useGameStore.getState().player.budget,
          line: events.linesByLU[line.luId] || {},
          completed: false,
          skipped: true,
          cardAnswers: getCardAnswers(line.luId, true),
          cardStates: getCardStates(line.luId),
        },
      }, (res) => {
        if (!res?.ok) console.warn('events:save failed before skip:', res?.error);
      });
    }

    skipEventLine(line.luId);

    line.cards.forEach((card, ci) => {
      const key = cardStateKey(ci);
      const rev = events.revealedCards[line.luId] || {};
      if (readCardState(rev, ci)?.revealed) return;
      if (card.type === CARD_TYPES.OPPORTUNITY || card.type === CARD_TYPES.RANDOM) return; // остаётся рубашкой вверх
      revealEventCard(line.luId, key, {
        revealed: true, skipped: true, points: 0, timestamp: Date.now()
      });
    });

    if (lineStatsRef.current[line.luId]) {
      lineStatsRef.current[line.luId]._saved = false;
      lineStatsRef.current[line.luId].skipped = true;
    }

    setSkipConfirmData(null);
  };

  const cancelSkipLine = () => {
    setSkipConfirmData(null);
  };

  const handleComplete = () => {
    if (!canCompleteStage()) return;
    playableLines.forEach(line => {
      saveLineToServer(line.luId, { completed: true });
    });
    completeEvents();
    onComplete();
  };

  const confirmNextYear = () => {
    if (player.sessionId && !getSocket()?.connected) return;
    setShowYearEndModal(false);
    const socket = getSocket();
    const isOnline = !!(socket?.connected && player.sessionId);
    if (isOnline) {
      setWaiting(true);
      setReadyCount(0);
      socket.emit('year:ready', { year: globalYear }, (res) => {
        if (res) { setReadyCount(res.readyCount); setTotalCount(res.totalCount); }
      });
    } else {
      const nextYear = globalYear + 1;
      resetEventCardsForNewYear(nextYear);
      applyYearTransitionForAllLUs(globalYear);
      onComplete();
      setTimeout(() => advanceToNextYear(), 0);
    }
  };

  const renderCard = (card, cardIndex, lineIndex, line) => {
    const luId = line.luId;
    const rev = readCardState(events.revealedCards[luId], cardIndex);
    const skipped = isLineSkipped(lineIndex);
    const cancelled = rev?.cancelled;

    const normalizeEffect = (data) => {
      if (data?.effect) return data.effect;
      if (typeof data?.points === 'number') return { type: 'points', value: data.points };
      return { type: 'points', value: 0 };
    };

    if (card.type === CARD_TYPES.RISK) {
      const parts = card.data.description.split(':');
      const title = parts[0].trim();
      const desc = parts.slice(1).join(':').trim();
      const effect = normalizeEffect(card.data);
      const badgeTxt = effect.type === 'money'
        ? (effect.value > 0 ? '+' : '') + effect.value + '₽'
        : (effect.value > 0 ? '+' : '') + String(effect.value);
      const isPickable = cancelPickMode && cancelSource?.luId === luId && !cancelled;
      return (
        <div key={cardIndex}
          className={[styles.riskCard, cancelled ? styles.riskCancelled : '', isPickable ? styles.riskPickable : ''].join(' ')}
          onClick={() => isPickable && handleCancelRisk(lineIndex, cardIndex, card)}
          title={isPickable ? 'Нажмите, чтобы отменить этот риск' : undefined}
        >
          <CardImage src={resolveCardImage(card)} alt="Риск" className={styles.riskBgImage} />
          <div className={styles.riskBadge}>{cancelled ? '✕' : badgeTxt}</div>
          {cancelled && <div className={styles.riskCancelBanner}>ОТМЕНЁН</div>}
          <div className={styles.riskFooter}>
            <div className={styles.riskTitle}>{title}</div>
            {desc && <div className={styles.riskDesc}>{desc}</div>}
          </div>
        </div>
      );
    }

    if (card.type === CARD_TYPES.OPPORTUNITY) {
      const flipKey = `${luId}-${cardIndex}`;
      const isFlipped = flippedCards.has(flipKey) || flippedCards.has(`${lineIndex}-${cardIndex}`);
      return (
        <div key={cardIndex}
          ref={element => {
            if (element) opportunityCardRefs.current.set(flipKey, element);
            else opportunityCardRefs.current.delete(flipKey);
          }}
          className={`${styles.eventCard} ${styles.opportunity} ${rev?.revealed ? `${styles.revealed} ${styles.answered}` : ''} ${answerFeedback?.luId === luId && answerFeedback.cardIndex === cardIndex ? (answerFeedback.correct ? styles.answerCardCorrect : styles.answerCardWrong) : ''}`}
          onClick={() => {
            if (rev?.revealed || skipped) return;
            if (!isFlipped) flipCard(flipKey);
            handleCardClick(lineIndex, cardIndex, card);
          }}
          style={{ cursor: rev?.revealed || skipped ? 'default' : 'pointer' }}
          title={!isFlipped && !rev?.revealed ? 'Нажмите, чтобы открыть карту' : undefined}
        >
          {!isFlipped && !rev?.revealed ? (
            <>
              <img src={POSSIBILITY_BACK_IMG} alt="Возможность (рубашка)" className={styles.cardBackImg} />
              {skipped ? (
                <div style={{ position: 'absolute', bottom: 8, left: 0, right: 0, textAlign: 'center', fontSize: '0.72rem', fontWeight: 700, color: '#fff', background: 'rgba(0,0,0,0.45)', padding: '3px 0', letterSpacing: '0.03em' }}>Пропущено</div>
              ) : (
                <div className={styles.opportunityPointsBadge}>+{card.data.points}</div>
              )}
            </>
          ) : rev?.revealed ? (
            <>
              <CardImage src={resolveCardImage(card)} alt="Возможность" className={styles.riskBgImage} />
              <div className={`${styles.riskBadge} ${rev.correct ? styles.oppBadgeCorrect : styles.oppBadgeWrong}`}>
                {rev.points > 0 ? `+${rev.points}` : '0'}
              </div>
              <div className={`${styles.riskFooter} ${rev.correct ? styles.oppFooterCorrect : styles.oppFooterWrong}`}>
                <div className={styles.riskTitle}>{card.data.question}</div>
                {rev.selectedAnswers?.length > 0 && (
                  <div className={`${styles.riskDesc} ${rev.correct ? styles.oppAnswerCorrect : styles.oppAnswerWrong}`}>
                    Ваш ответ: {rev.selectedAnswers.map(i => card.data.options[i]).join(', ')}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className={styles.cardFront}>
              <div className={styles.opportunityPreview}>
                <span style={{ fontSize: '2rem' }}></span>
                <span className={styles.points} style={{ color: '#2e7d32', fontSize: '1.5rem' }}>+{card.data.points}</span>
                <span style={{ fontSize: '0.75rem', color: '#666', marginTop: '5px' }}>Нажмите</span>
              </div>
            </div>
          )}
        </div>
      );
    }

    const effect = normalizeEffect(card.data);
    const isPos = effectIsPositive(effect);
    const effLabel = fmtEffect(effect);
    return (
      <div key={cardIndex}
        className={`${styles.randomCard} ${rev?.revealed ? (isPos ? styles.randomPos : styles.randomNeg) : ''} ${styles.optionalCard}`}
        onClick={() => !rev?.revealed && !skipped && handleCardClick(lineIndex, cardIndex, card)}
        style={{ cursor: rev?.revealed || skipped ? 'default' : 'pointer' }}
      >
        {!rev?.revealed ? (
          <div className={styles.randomBack}>
            <img src={RANDOM_BACK_IMG} alt="Случайность (рубашка)" className={styles.cardBackImg} />
            <div className={styles.randomBackOverlay}>
              {skipped ? (
                <span className={styles.optionalBadge}>Пропущено</span>
              ) : (
                <span className={styles.optionalBadge}>необяз.</span>
              )}
            </div>
          </div>
        ) : (
          <div className={styles.randomFront}>
            <CardImage src={resolveCardImage(card)} alt="Случайность" className={styles.randomBgImage} />
            <div className={styles.randomFrontOverlay}>
              {rev.played ? (
                <><span className={styles.randomEffectBadge}>{effLabel}</span><span className={styles.randomTitle}>{card.data.title}</span></>
              ) : (
                <><span className={styles.randomSkippedBadge}>Не сыграна</span><span className={styles.randomTitle}>{card.data.title}</span></>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const totalSpent =
    Object.values(research.progressByLU).reduce((s, p) => s + (p.totalSpent || 0), 0) +
    (fieldWork.totalSpent || 0) +
    (events.totalMoneySpent || 0) +
    (licenseUnits?.owned ?? []).reduce((s, lu) => s + (lu.cost || 0), 0) +
    Object.values(gridCells?.owned ?? {}).reduce((s, c) => s + (c.auctionPrice || 0), 0);

  const incompleteCount = playableLines.filter((_, i) => !isLineComplete(i) && !isLineSkipped(i)).length;

  return (
    <div className={styles.eventsZone} data-motion={EVENT_ANIMATIONS_ENABLED ? 'on' : 'off'}>
      <GlobalTimer />

      <div className={styles.researchMapControls}>
        <button className={`${styles.researchControlBtn} ${styles.researchBackBtn}`} onClick={onBack}>← Назад</button>
        <button className={`${styles.researchControlBtn} ${styles.researchBackBtn}`} onClick={onMenu}>В меню</button>
        <div className={styles.nextBtnWrap}>
          <button className={`${styles.researchControlBtn} ${styles.researchNextBtn}`} onClick={handleComplete} disabled={!canCompleteStage()}>
            Далее — К полевым работам
          </button>
          {!canCompleteStage() && incompleteCount > 0 && (
            <div className={styles.nextBtnHint}>
              Осталось завершить: {incompleteCount} {incompleteCount === 1 ? 'участок' : incompleteCount < 5 ? 'участка' : 'участков'}
            </div>
          )}
        </div>
      </div>

      {poolError && (
        <div className={styles.poolError}>
          Не удалось загрузить карточки событий с сервера.
          <button className={styles.researchControlBtn} onClick={loadPool}>Повторить</button>
        </div>
      )}
      {!poolReady && !poolError && playableLines.length > 0 && (
        <div className={styles.poolError}>Загружаем карточки событий…</div>
      )}
      {poolReady && playableLines.some(line => !line.cards?.length && !(events.skippedLines[line.luId] || []).length) && (
        <div className={styles.poolError}>
          Карточки событий пока не сформированы.
          <button className={styles.researchControlBtn} onClick={loadPool}>Повторить загрузку</button>
        </div>
      )}

      <div className={styles.luSection}>
        <h2 className={styles.panelTitle}>Зона событий</h2>
        <div className={styles.luSectionLabel}>Выберите участок:</div>
        <div className={styles.luCardsRow}>
          {ownedLUs.map(lu => {
            const status = getLUStatus(lu.cellRef);
            const isActive = lu.cellRef === activeLUId;
            const score = events.lineScores?.[lu.cellRef] ?? 0;
            const line = events.linesByLU[lu.cellRef];
            const hasRes = hasResearchForLU(lu.cellRef);
            const totalQ = line?.cards?.filter(c => c.type === CARD_TYPES.OPPORTUNITY).length ?? 0;
            const revMap = events.revealedCards[lu.cellRef] || {};
            const answeredQ = line?.cards?.reduce((count, card, ci) => {
              return card.type === CARD_TYPES.OPPORTUNITY && readCardState(revMap, ci)?.revealed ? count + 1 : count;
            }, 0) ?? 0;
            return (
              <div key={lu.cellRef} onClick={() => setActiveLUId(lu.cellRef)}
                className={[styles.luCard, isActive ? styles.luCardActive : '', styles['luSt_' + status]].join(' ')}>
                <div className={styles.luCardRef}>{displayCellRef(lu.cellRef)}</div>
                <div className={styles.luCardName}>{lu.name}</div>
                <div className={styles.luCardMeta}>
                  {hasRes && line?.successRate != null && <span className={styles.metaMob}>Успех {line.successRate}%</span>}
                  {score !== 0 && (
                    <span className={[styles.metaScore, score >= 0 ? styles.metaPos : styles.metaNeg].join(' ')}>
                      {score >= 0 ? '+' : ''}{score}
                    </span>
                  )}
                </div>
                {hasRes && totalQ > 0 && (
                  <div className={styles.luProgress}>
                    <span className={styles.luProgressCount}>{answeredQ}/{totalQ}</span>
                    <div className={styles.luProgressBar}>
                      <div className={styles.luProgressFill} style={{ width: `${(answeredQ / totalQ) * 100}%` }} />
                    </div>
                  </div>
                )}
                <div className={styles.luCardStatus}>
                  {status === 'done' ? 'Пройдено' : status === 'skipped' ? 'Пропущено' : status === 'noResearch' ? 'Нет НИР' : 'В процессе'}
                </div>
              </div>
            );
          })}
        </div>
        <BudgetBar
          budget={player.budget}
          spent={totalSpent}
          phaseSpent={events.moneySpentByYear?.[globalYear] || 0}
          theme="light"
        />
      </div>

      <div className={styles.activeLineArea}>
        {!activeLU ? (
          <div className={styles.emptyMsg}>Нет купленных участков</div>
        ) : !activeLine ? (
          <div className={styles.emptyMsg}>
            Для участка <strong>{displayCellRef(activeLU.cellRef)}</strong> не проводились НИРы в этом году.
          </div>
        ) : (
          <div className={`${styles.eventLine} ${activeLine.generatedAt && Math.abs(enteredAt - activeLine.generatedAt) < 5000 ? styles.newLine : ''}`}>
            <div className={styles.lineHeader}>
              <div className={styles.lineHeaderLeft}>
                <h3>{activeLine.luName?.replace(activeLine.luId, displayCellRef(activeLine.luId))}</h3>
                <span className={styles.successRate}>Успешность: {activeLine.successRate}%</span>
              </div>
              <div className={styles.lineStats}>
                <span className={`${styles.lineScore} ${getLineScore(activeLineIndex) >= 0 ? styles.positive : styles.negative}`}>
                  Счёт: {getLineScore(activeLineIndex) >= 0 ? '+' : ''}{getLineScore(activeLineIndex)}
                </span>

                {isLineSkipped(activeLineIndex) && <span className={`${styles.lineStatus} ${styles.skipped}`}>⏭️ Пропущено</span>}
                {isLineComplete(activeLineIndex) && !isLineSkipped(activeLineIndex) && (
                  <span className={styles.lineStatus}>
                    {getLineScore(activeLineIndex) >= 0 ? 'Пройдено ✅' : 'Провалено ❌'}
                  </span>
                )}
                {!isLineComplete(activeLineIndex) && !isLineSkipped(activeLineIndex) && (
                  <button className={styles.skipLineBtn} onClick={() => handleSkipLine(activeLineIndex)} disabled={!poolReady || !activeLine?.cards?.length}>Пропустить</button>
                )}
              </div>
            </div>
            <div className={styles.cardsRow}>
              {activeLine.cards.map((card, ci) => renderCard(card, ci, activeLineIndex, activeLine))}
            </div>
            {activeLine.cards.some(c => c.type === CARD_TYPES.RANDOM) && (
              <div className={styles.randomHint}>Крайняя правая карточка («случайность») необязательна</div>
            )}
          </div>
        )}
        {nonResearchLines.length > 0 && (
          <div className={styles.noResearchSection}>
            <p className={styles.noResearchLabel}>Участки без НИРов в этом году:</p>
            <div className={styles.noResearchList}>
              {nonResearchLines.map(line => <span key={line.luId} className={styles.noResearchItem}>{line.luName?.replace(line.luId, displayCellRef(line.luId))}</span>)}
            </div>
          </div>
        )}
      </div>

      {selectedCard && (
        <div className={styles.cardModalOverlay}>
          <div className={`${styles.cardRevealStage} ${selectedCard.card.type === CARD_TYPES.RANDOM ? styles.cardRevealStageRandom : ''}`}>
            <div
              className={`${styles.cardRevealTurn} ${!EVENT_ANIMATIONS_ENABLED || settledCardKey === `${selectedCard.luId}-${selectedCard.cardIndex}` ? styles.cardRevealTurnSettled : ''}`}
              key={`${selectedCard.luId}-${selectedCard.cardIndex}`}
              onAnimationEnd={event => {
                if (event.target === event.currentTarget) {
                  setSettledCardKey(`${selectedCard.luId}-${selectedCard.cardIndex}`);
                }
              }}
            >
              <div className={styles.cardRevealBack} aria-hidden="true">
                <img
                  src={selectedCard.card.type === CARD_TYPES.RANDOM ? RANDOM_BACK_IMG : POSSIBILITY_BACK_IMG}
                  alt=""
                />
              </div>
              <div className={`${styles.cardModal} ${selectedCard.card.type === CARD_TYPES.RANDOM ? styles.cardModalRandom : ''}`} onClick={e => e.stopPropagation()}>
            {selectedCard.card.type === CARD_TYPES.OPPORTUNITY && (() => {
              const maxSelections = selectCountOf(selectedCard.card);
              const isMultipleChoice = maxSelections > 1;
              const canConfirm = selectedAnswers.length === maxSelections && !answerPending;
              const optionImages = resolveOptionImages(selectedCard.card);

              return (
                <div className={styles.opportunityModal}>
                  <h3>Карточка возможности</h3>
                  <div className={styles.mustAnswerHint}>
                    {isMultipleChoice
                      ? `Выберите ${maxSelections} варианта ответа, затем нажмите "Подтвердить ответ"`
                      : 'Выберите ответ, затем нажмите "Подтвердить ответ"'}
                  </div>
                  <div className={styles.cardContent}>
                    {resolveCardImage(selectedCard.card) && (
                      <div className={styles.modalImageWrap}>
                        <CardImage src={resolveCardImage(selectedCard.card)} alt="Иллюстрация" className={styles.modalImage} />
                      </div>
                    )}
                    <p className={styles.question}>{selectedCard.card.data.question}</p>
                    <div className={`${styles.options} ${optionImages ? styles.optionsImages : ''}`}>
                      {selectedCard.card.data.options.map((opt, i) => (
                        <button
                          key={i}
                          className={`${styles.optionBtn} ${optionImages ? styles.optionImageBtn : ''} ${selectedAnswers.includes(i) ? styles.optionBtnSelected : ''}`}
                          onClick={() => handleSelectAnswer(i)}
                        >
                          {optionImages?.[i]
                            ? <>
                                <img src={optionImages[i]} alt={opt} decoding="async" className={styles.optionImage} />
                                <span className={styles.optionImageLabel}>{opt}</span>
                              </>
                            : opt}
                          {selectedAnswers.includes(i) && <span className={styles.checkmark}></span>}
                        </button>
                      ))}
                    </div>
                    <div className={styles.selectionInfo}>
                      <span className={styles.selectionCount}>
                        Выбрано: {selectedAnswers.length} из {maxSelections}
                      </span>
                    </div>
                    <div className={styles.confirmButtonContainer}>
                      <button
                        className={`${styles.confirmAnswerBtn} ${canConfirm ? styles.confirmActive : styles.confirmDisabled}`}
                        onClick={handleConfirmAnswer}
                        disabled={!canConfirm}
                      >
                        {answerPending ? 'Проверяем…' : 'Подтвердить ответ'}
                      </button>
                    </div>
                    {answerError && <p className={styles.answerError}>{answerError}</p>}
                    <p className={styles.pointsInfo}>За правильный ответ: +{selectedCard.card.data.points}</p>
                  </div>
                </div>
              );
            })()}
            {selectedCard.card.type === CARD_TYPES.RANDOM && (() => {
              const effect = selectedCard.card.data.effect
                || (typeof selectedCard.card.data.points === 'number' ? { type: 'points', value: selectedCard.card.data.points } : { type: 'points', value: 0 });
              const isPos = effectIsPositive(effect);
              return (
                <div className={styles.randomCardFace}>
                  <div className={styles.randomCardFaceImage}>
                    <CardImage src={resolveCardImage(selectedCard.card)} alt="Случайность" className={styles.randomCardFaceImg} />
                    <div className={styles.randomCardFaceTypeBadge}>🎲 СЛУЧАЙНОСТЬ</div>
                  </div>
                  <div className={styles.randomCardFaceBody}>
                    <p className={styles.randomCardFaceTitle}>{selectedCard.card.data.title}</p>
                    {selectedCard.card.data.description && (
                      <p className={styles.randomCardFaceDesc}>{selectedCard.card.data.description}</p>
                    )}
                    <div className={[styles.randomCardFaceEffect, isPos ? styles.effectPos : styles.effectNeg].join(' ')}>
                      {fmtEffect(effect)}
                      {effect.type === 'cancel' && <span className={styles.effectHint}> — выберите карточку риска для отмены</span>}
                    </div>
                    <button className={styles.randomCardFaceBtn} onClick={handlePlayRandom}>Сыграть карточку</button>
                  </div>
                </div>
              );
            })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {answerFeedback && (
        <>
          <div className={styles.answerAnnouncement} role="status" aria-live="polite">
            {answerFeedback.correct ? `Верно! +${answerFeedback.points} очков` : 'Неверно'}
          </div>
          {EVENT_ANIMATIONS_ENABLED && answerFeedback.correct && (
            <div
              key={`${answerFeedback.luId}-${answerFeedback.cardIndex}`}
              className={styles.answerFireworks}
              style={{ left: answerFeedback.x, top: answerFeedback.y }}
              aria-hidden="true"
            >
              {Array.from({ length: 16 }, (_, index) => (
                <span
                  key={index}
                  className={styles.answerSpark}
                  style={{ '--angle': `${index * 22.5}deg`, '--distance': `${72 + (index % 4) * 15}px`, '--delay': `${(index % 3) * 0.045}s` }}
                />
              ))}
            </div>
          )}
        </>
      )}

      {skipConfirmData && (
        <SkipConfirmModal
          lineName={skipConfirmData.line.luName?.replace(skipConfirmData.line.luId, displayCellRef(skipConfirmData.line.luId))}
          stats={skipConfirmData.stats}
          onConfirm={confirmSkipLine}
          onCancel={cancelSkipLine}
        />
      )}

      {showYearEndModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: '2.5rem', maxWidth: 480, width: '90%', boxShadow: '0 10px 40px rgba(0,0,0,0.3)' }}>
            <h3 style={{ textAlign: 'center', color: '#2e7d32', marginBottom: '1rem', fontSize: '1.4rem' }}>
              {isLastYear ? 'Завершить игру?' : `Завершить год ${globalYear}?`}
            </h3>
            <p style={{ textAlign: 'center', color: '#555', marginBottom: '1.5rem' }}>
              {isLastYear
                ? 'Это последний год. После подтверждения игра завершится.'
                : `Время вышло. Переходим к году ${globalYear + 1}.`}
            </p>
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button onClick={confirmNextYear} style={{ flex: 1, padding: '1rem', background: isLastYear ? '#c62828' : '#2fa394', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: '1.1rem', cursor: 'pointer' }}>
                {isLastYear ? 'Завершить игру' : `Перейти к году ${globalYear + 1}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {waiting && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: '2.5rem', maxWidth: 480, width: '90%', boxShadow: '0 10px 50px rgba(0,0,0,0.4)', textAlign: 'center' }}>
            <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⏳</div>
            <h3 style={{ color: '#2e7d32', marginBottom: '0.5rem', fontSize: '1.4rem' }}>
              {isLastYear ? 'Ожидание завершения игры' : 'Готовность команд'}
            </h3>
            <p style={{ color: '#666', marginBottom: '1.5rem' }}>Переход произойдёт по общему таймеру или по команде администратора</p>
            <div style={{ background: '#f0f0f0', borderRadius: 8, height: 12, marginBottom: '1rem', overflow: 'hidden' }}>
              <div style={{ width: `${(readyCount / Math.max(totalCount, 1)) * 100}%`, height: '100%', background: '#2fa394', borderRadius: 8, transition: 'width 0.4s ease' }} />
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#333' }}>
              {readyCount} / {totalCount} команд готовы
            </div>
            <p style={{ marginTop: '1rem', fontSize: '0.8rem', color: '#aaa' }}><WaitingTimer /></p>
          </div>
        </div>
      )}
      <EventsZoneTour globalYear={globalYear} onDone={() => {}} />
    </div>
  );
};

export default EventsZone;
