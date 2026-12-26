import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { MOBILIZATION_WORKS, normalizeResearchConfig, isResearchDoneForYear, getResearchSelectionDraft, hasResearchPurchasesForSelection } from './researchData';
import useGameStore from '../../store/gameStore';
import GlobalTimer, { WaitingTimer } from '../GlobalTimer';
import styles from './ResearchPanel.module.css';
import RefusalMap from './RefusalMap';
import GeologyInfoCard from '../Results/GeologyInfoCard';
import PipelineCompletionModal from './PipelineCompletionModal';
import { BLOCKED_CELLS } from '../RegionMap/blockedCells';
import { getDisplayCellRef } from '../RegionMap/regionMapRotation';
import { applyCompanyPlotProgress, normalizeCompanyPlotScenarios } from './companyPlotProgress';
import ResearchPanelTour, { RefusalTour } from './Researchpaneltour';
import BudgetBar from '../Budgetbar.jsx';
import { getSocket } from '../apiHelpers';
import { getLastSuccessfulSceneImage, getSceneImageFromMeta, resolveSceneImage, getScenario, WORK_SCENE_MAP } from './sceneUtils';


const REFUSAL_YEARS = [3, 5];
const REFUSAL_DURATION = 10 * 60;
const RESULTS_DURATION = 2 * 60;

const DRILLING_GROUP_A = ['drilling_5gs', 'drilling_6gs', 'drilling_7mzs']; // макс. 2 из 3
const DRILLING_GROUP_B = ['testing', 'mun'];                                 // макс. 1 из 2

const COLS_BY_YEAR = {
  1: ['srr_2d', 'srr_3d', '1pr'],
  2: ['srr_2d', 'srr_3d', '1pr'],
  3: ['srr_2d', 'srr_3d', '1pr'],
  4: ['srr_2d', 'srr_3d', '1pr', '3r'],
  5: ['3r'],
  6: ['drilling_5gs', 'drilling_6gs', 'drilling_7mzs', 'testing', 'mun'],
  7: ['drilling_5gs', 'drilling_6gs', 'drilling_7mzs', 'testing', 'mun'],
  8: ['drilling_5gs', 'drilling_6gs', 'drilling_7mzs', 'testing', 'mun'],
  9: ['depression', 'bsko', 'ppd', '3bs'],
  10: ['depression', 'bsko', 'ppd', '3bs'],
};


const fmt = (s) => {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

const isColActiveThisYear = (colId, year) => (COLS_BY_YEAR[year] || []).includes(colId);

const iterLabel = (year) => {
  if (year <= 4) return '1 — ГРР (годы 1–4)';
  if (year === 5) return '1б — Разведка 4Р (год 5)';
  if (year <= 8) return '2 — Бурение (годы 6–8)';
  return '3 — Добыча (годы 9–10)';
};


const defaultProgress = () => ({
  blockedColumns: [],
  mobilizedColumns: [],
  columnsByYear: {},
  skippedYears: [],
  completedYears: [],
  purchasedWorks: [],
  purchasedWorksByYear: {},
  purchasedCellsByYear: {},
  successRatesByYear: {},
  totalSpent: 0,
  purchasedCells: {},
  successRates: {},
});


function applyYearTransition(prog, prevYear, eventsScore) {
  const prevCol = prog.columnsByYear?.[prevYear];
  const skipped = (prog.skippedYears || []).includes(prevYear);
  let blocked = [...(prog.blockedColumns || [])];
  if (prevCol && !skipped && eventsScore >= 0) {
    if (!blocked.includes(prevCol)) blocked.push(prevCol);
  }
  return { ...prog, blockedColumns: blocked, purchasedCells: {}, successRates: {} };
}


const MOB_GROUPS = [
  { ids: ['srr_2d', 'srr_3d'], label: 'СЕЙСМОРАЗВЕДКА', cls: 'colGroupGray' },
  { ids: ['1pr', '3r'], label: 'ПОИСКОВО-РАЗВЕДОЧНОЕ БУРЕНИЕ', cls: 'colGroupOrange' },
  { ids: ['drilling_5gs', 'drilling_6gs', 'drilling_7mzs', 'testing', 'mun'], label: 'ПРОЕКТИРОВАНИЕ РАЗРАБОТКИ', cls: 'colGroupBeige' },
  { ids: ['depression', 'bsko', 'ppd', '3bs'], label: 'УПРАВЛЕНИЕ РАЗРАБОТКОЙ', cls: 'colGroupBlue' },
];

const getColGroup = (colId) => MOB_GROUPS.find(g => g.ids.includes(colId)) || MOB_GROUPS[0];


export default function ResearchPanel({ onComplete, onBack, onMenu }) {
  const {
    player, gridCells, licenseUnits, research, events, fieldWork, results,
    markYearSkippedForLU, resetEventCardsForNewYear, applyYearTransitionForAllLUs,
    setGlobalPhase, pauseGlobalTimer, resumeGlobalTimer, stopGlobalTimer,
    advanceToNextYear, setResultsYearEnd,
  } = useGameStore();

  const globalTimer = useGameStore(s => s.globalTimer);
  const globalYear = useGameStore(s => s.game.currentYear);
  const connectionStatus = useGameStore(s => s.connectionStatus);
  useEffect(() => {
    useGameStore.setState(st => {
      const nextResearch = applyCompanyPlotProgress(st.research, st.gridCells.owned);
      const cellScenarios = normalizeCompanyPlotScenarios(st.cellScenarios, st.gridCells.owned);
      return nextResearch === st.research && cellScenarios === st.cellScenarios
        ? st : { research: nextResearch, cellScenarios };
    });
  }, [gridCells.owned]);
  const otherTeamsScene  = useGameStore(s => s.otherTeamsScene);
  const cellScenarios    = useGameStore(s => s.cellScenarios);
  const triggerRefusal = useGameStore(s => s.triggerRefusal);
  const companyExchangeRecovery = useGameStore(s => s.companyExchangeRecovery);
  const postRefusalGeologyRecoveryRef = useGameStore(s => s.postRefusalGeologyRecoveryRef);
  const setTriggerRefusal = useGameStore(s => s.setTriggerRefusal);
  const setShowRegionMapBanner = useGameStore(s => s.setShowRegionMapBanner);
  const timeRemaining = globalTimer.timeRemaining;

  const socket = getSocket();
  const mapRotation = player.sessionConfig?.regionMapRotation;
  const displayCellRef = ref => getDisplayCellRef(ref, mapRotation);

  const persistResearchProgress = (luId, progress, year = globalYear) => {
    if (!player.sessionId) return Promise.resolve({ ok: true });
    const currentSocket = getSocket();
    if (!currentSocket?.connected || !progress) return Promise.resolve({ ok: false, error: 'DISCONNECTED' });
    return new Promise(resolve => {
      currentSocket.timeout(10000).emit('research:save', {
        luId, year,
        data: {
          columnId: progress.columnsByYear?.[year] || null,
          purchasedWorks: progress.purchasedWorksByYear?.[year] || [],
          successRates: progress.successRatesByYear?.[year] || {},
          totalSpent: progress.spentByYear?.[year] || 0,
          skipped: (progress.skippedYears || []).includes(year),
          completed: (progress.completedYears || []).includes(year),
        },
      }, (error, result) => {
        const response = error ? { ok: false, error: 'TIMEOUT' } : result;
        if (!response?.ok) console.warn('research:save failed:', response?.error);
        resolve(response ?? { ok: false, error: 'NO_RESPONSE' });
      });
    });
  };

  const [showYearResultsModal, setShowYearResultsModal] = useState(false);
  const [localResultsLeft, setResultsTimeRemaining] = useState(RESULTS_DURATION);
  const resultsTimeRemaining = player.sessionId ? timeRemaining : localResultsLeft;
  const resultsTimerRef = useRef(null);
  const resultsDeadlineRef = useRef(null);

  const [showFinalModal, setShowFinalModal] = useState(false);
  const [showRefusalModal, setShowRefusalModal] = useState(false);
  const [showRefusalIntro, setShowRefusalIntro] = useState(false);
  const [postRefusalGeologyRef, setPostRefusalGeologyRef] = useState(null);
  const [showPipelineModal, setShowPipelineModal] = useState(false);
  const [showPostRefusalModal, setShowPostRefusalModal] = useState(false);
  const [showCompanyExchangeModal, setShowCompanyExchangeModal] = useState(false);
  const [exchangeMyRef, setExchangeMyRef] = useState(null);
  const [exchangeCompanyRef, setExchangeCompanyRef] = useState(null);
  const [exchangeError, setExchangeError] = useState('');
  const [exchangeSaving, setExchangeSaving] = useState(false);
  const exchangeSubmittingRef = useRef(false);
  const [showYearConfirm, setShowYearConfirm] = useState(false);
  const [refusalRefs, setRefusalRefs] = useState([]);

  const keepCount = globalYear === 5 ? 1 : 2;
  const requiredRefusalCount = Math.max(0, Object.keys(gridCells.owned).length - keepCount);
  const [purchaseModal, setPurchaseModal] = useState(null);
  const [purchasePending, setPurchasePending] = useState(false);
  const [purchaseError, setPurchaseError] = useState('');
  const purchasePendingRef = useRef(false);

  const [refusalLeft, setRefusalLeft] = useState(0);
  const [inRefusal, setInRefusal] = useState(false);
  const refusalIntervalRef = useRef(null);
  const refusalDeadlineRef = useRef(null);
  const displayedRefusalLeft = player.sessionId && globalTimer.pendingRefusal
    ? globalTimer.refusalTimeLeft : refusalLeft;
  const refusalSubmittingRef = useRef(false);
  const refusalFinishedRef = useRef(false);
  const [refusalSaving, setRefusalSaving] = useState(false);
  const [refusalError, setRefusalError] = useState('');

  const { selectedLUs, selectedCol, activeLURef } = getResearchSelectionDraft(
    research, globalYear, player.teamId, player.sessionId, gridCells.owned);
  const activeLU = activeLURef && gridCells.owned[activeLURef]
    ? gridCells.owned[activeLURef]
    : selectedLUs.length ? gridCells.owned[selectedLUs[0]] : null;

  const updateSelectionDraft = change => useGameStore.setState(st => {
    const previous = st.research.selectionDraft;
    const current = previous?.year === globalYear
      && previous?.teamId === st.player.teamId
      && previous?.sessionId === st.player.sessionId
      ? previous : { selectedLUs: [], selectedCol: null, activeLURef: null };
    const next = change(current);
    return { research: {
      ...st.research,
      selectionDraft: {
        ...next, year: globalYear, teamId: st.player.teamId, sessionId: st.player.sessionId,
      },
    } };
  });
  const setSelectedLUs = value => updateSelectionDraft(current => {
    const next = typeof value === 'function' ? value(current.selectedLUs) : value;
    return {
      ...current,
      selectedLUs: next,
      selectedCol: next.length ? current.selectedCol : null,
      activeLURef: next.includes(current.activeLURef) ? current.activeLURef : next[0] ?? null,
    };
  });
  const setActiveLU = lu => updateSelectionDraft(current => ({
    ...current, activeLURef: lu?.cellRef ?? null,
  }));
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const [waiting, setWaiting] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [readyTeamIds, setReadyTeamIds] = useState([]);
  const [yearReadyError, setYearReadyError] = useState('');
  const savedWaiting = results.yearEnd?.year === globalYear && results.yearEnd.step === 'waiting';
  const waitingReadyCount = savedWaiting ? results.yearEnd.readyCount ?? 0 : readyCount;
  const waitingTotalCount = savedWaiting ? results.yearEnd.totalCount ?? 0 : totalCount;
  const waitingReadyTeams = savedWaiting ? results.yearEnd.readyTeamIds || [] : readyTeamIds;

  useEffect(() => {
    setGlobalPhase('RESEARCH');
  }, []);

  useEffect(() => {
    if (showYearConfirm || purchaseModal || showYearResultsModal) pauseGlobalTimer();
    else if (!inRefusal) resumeGlobalTimer();
  }, [showYearConfirm, purchaseModal, showYearResultsModal, inRefusal]);

  useEffect(() => {
    if (player.sessionId || !showYearResultsModal) return;
    resultsDeadlineRef.current = Date.now() + RESULTS_DURATION * 1000;
    resultsTimerRef.current = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((resultsDeadlineRef.current - Date.now()) / 1000));
      setResultsTimeRemaining(remaining);
      if (remaining === 0) clearInterval(resultsTimerRef.current);
    }, 250);
    return () => {
      clearInterval(resultsTimerRef.current);
      resultsDeadlineRef.current = null;
    };
  }, [showYearResultsModal, player.sessionId]);

  useEffect(() => {
    if (!socket) return;

    const onReadyStatus = ({ readyCount: rc, totalCount: tc, readyTeams }) => {
      setReadyCount(rc);
      setTotalCount(tc);
      setReadyTeamIds(readyTeams || []);
    };

    const onYearAdvanced = () => {
      setWaiting(false);
      if (refusalIntervalRef.current) {
        clearInterval(refusalIntervalRef.current);
        refusalIntervalRef.current = null;
      }
      setInRefusal(false);
      setShowRefusalIntro(false);
      setShowRefusalModal(false);
    };

    const onGameOver = () => {
      setWaiting(false);
      setShowFinalModal(true);
    };

    socket.on('year:ready_status', onReadyStatus);
    socket.on('year:advanced', onYearAdvanced);
    socket.on('game:over', onGameOver);

    return () => {
      socket.off('year:ready_status', onReadyStatus);
      socket.off('year:advanced', onYearAdvanced);
      socket.off('game:over', onGameOver);
    };
  }, [socket]);

  const startRefusalTimer = useCallback(() => {
    const activate = (deadline) => {
      if (refusalIntervalRef.current) clearInterval(refusalIntervalRef.current);
      refusalSubmittingRef.current = false;
      refusalFinishedRef.current = false;
      setRefusalSaving(false);
      setRefusalError('');
      refusalDeadlineRef.current = deadline;
      if (!player.sessionId) setRefusalLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
      setInRefusal(true);
      setShowRefusalIntro(false);
      setShowRefusalModal(true);
      stopGlobalTimer();
      if (player.sessionId) return;
      refusalIntervalRef.current = setInterval(() => {
        const remaining = Math.max(0, Math.ceil((refusalDeadlineRef.current - Date.now()) / 1000));
        setRefusalLeft(remaining);
        if (remaining === 0) {
          clearInterval(refusalIntervalRef.current);
          refusalIntervalRef.current = null;
        }
      }, 250);
    };
    if (!player.sessionId) {
      activate(Date.now() + REFUSAL_DURATION * 1000);
      return;
    }
    if (!socket?.connected) {
      setRefusalError('Нет связи с сервером. Повторите после подключения.');
      return;
    }
    setRefusalSaving(true);
    socket.timeout(5000).emit('cell:refusal_begin', { year: globalYear }, (error, response) => {
      if (useGameStore.getState().globalTimer.currentYear !== globalYear) return;
      if (error || !response?.ok) {
        setRefusalSaving(false);
        setRefusalError('Выбор участков сейчас недоступен. Проверьте, не стоит ли игра на паузе.');
        return;
      }
      if (response.decision) {
        setRefusalSaving(false);
        setShowRefusalIntro(false);
        if (globalYear === 3 && response.decision.exchange_status === 'pending') {
          setShowPostRefusalModal(true);
        } else if (globalYear === 3) {
          setShowYearResultsModal(true);
        } else if (globalYear === 5) {
          setPostRefusalGeologyRef(Object.keys(useGameStore.getState().gridCells.owned)[0] || '');
        }
        return;
      }
      activate(null);
    });
  }, [stopGlobalTimer, player.sessionId, globalTimer.pendingRefusal, globalYear, socket]);

  useEffect(() => {
    if (!player.sessionId || !globalTimer.pendingRefusal || !refusalIntervalRef.current) return;
    clearInterval(refusalIntervalRef.current);
    refusalIntervalRef.current = null;
  }, [player.sessionId, globalTimer.pendingRefusal]);

  const openRefusalIntro = useCallback(() => {
    stopGlobalTimer();
    setShowRefusalIntro(true);
  }, [stopGlobalTimer]);

  const stopRefusalTimer = useCallback(() => {
    if (refusalIntervalRef.current) { clearInterval(refusalIntervalRef.current); refusalIntervalRef.current = null; }
    refusalDeadlineRef.current = null;
    setInRefusal(false);
  }, []);

  useEffect(() => {
    return () => {
      if (refusalIntervalRef.current) clearInterval(refusalIntervalRef.current);
      if (resultsTimerRef.current) clearInterval(resultsTimerRef.current);
    };
  }, []);

  // Открываем модалку отказа, если пришли с экрана ResultsPanel
  useEffect(() => {
    if (!triggerRefusal || (player.sessionId && !globalTimer.pendingRefusal)) return;
    setTriggerRefusal(false);
    setPurchaseModal(null);
    setShowPipelineModal(false);
    setWaiting(false);
    setShowYearConfirm(false);
    setShowYearResultsModal(false);
    openRefusalIntro();
  }, [triggerRefusal, setTriggerRefusal, openRefusalIntro, player.sessionId, globalTimer.pendingRefusal]);

  const prevYearRef = useRef(globalYear);
  useEffect(() => {
    if (prevYearRef.current === globalYear) return;
    const prevYear = prevYearRef.current;
    if (player.sessionId) {
      setPurchaseModal(null);
      setInRefusal(false);
      setShowRefusalModal(false);
      setShowRefusalIntro(false);
      setShowCompanyExchangeModal(false);
      setShowPostRefusalModal(false);
      setShowYearResultsModal(false);
      setShowYearConfirm(false);
      setPostRefusalGeologyRef(null);
      setShowPipelineModal(false);
      setWaiting(false);
      setRefusalSaving(false);
      setExchangeSaving(false);
      exchangeSubmittingRef.current = false;
      setRefusalRefs([]);
    }
    prevYearRef.current = globalYear;

    // После перехода с года отказа — переходим на карту региона с плашкой
    if (REFUSAL_YEARS.includes(prevYear)) {
      setShowRegionMapBanner(true);
    }

    const currentResearch = useGameStore.getState().research;
    const currentEvents = useGameStore.getState().events;

    if (currentResearch.yearTransitionApplied) {
      useGameStore.setState(st => ({ research: { ...st.research, yearTransitionApplied: false } }));
    } else {
      const updProg = { ...currentResearch.progressByLU };
      Object.keys(updProg).forEach(luId => {
        const score =
          currentEvents?.historyByYear?.[prevYear]?.lineScores?.[luId]
          ?? currentEvents?.lineScores?.[luId]
          ?? 0;
        updProg[luId] = applyYearTransition(updProg[luId], prevYear, score);
      });
      useGameStore.setState({ research: { ...currentResearch, progressByLU: updProg } });
    }

    resetSelection();
    setActiveLU(null);
    setGlobalPhase('RESEARCH');
  }, [globalYear]);


  const handleYearEnd = useCallback(() => {
    if (globalYear >= 10) { setTimeout(() => setShowFinalModal(true), 200); return; }
    if (REFUSAL_YEARS.includes(globalYear)) { openRefusalIntro(); return; }
    setShowYearResultsModal(true);
  }, [globalYear, openRefusalIntro]);

  useEffect(() => {
    if (player.sessionId || timeRemaining > 0 || inRefusal) return;
    handleYearEnd();
  }, [timeRemaining]);

  const doFinishYear = () => {
    stopGlobalTimer();
    setShowYearConfirm(false);
    if (!player.sessionId && REFUSAL_YEARS.includes(globalYear)) { openRefusalIntro(); }
    else setShowYearResultsModal(true);
  };

  const goToNextYear = useCallback(() => {
    if (player.sessionId && !socket?.connected) return;
    stopRefusalTimer();
    setShowRefusalModal(false);
    setRefusalRefs([]);
  }, [stopRefusalTimer, player.sessionId, socket?.connected]);

  const confirmNextYear = useCallback(() => {
    if (player.sessionId && !socket?.connected) {
      setYearReadyError('Нет связи с сервером. Повторите попытку после подключения.');
      return;
    }
    clearInterval(resultsTimerRef.current);
    setShowYearResultsModal(false);
    setResultsTimeRemaining(RESULTS_DURATION);
    setYearReadyError('');

    if (globalYear === 8 && !showPipelineModal) {
      setShowPipelineModal(true);
      return;
    }
    setShowPipelineModal(false);

    if (!player.sessionId && globalYear >= 10) { setShowFinalModal(true); return; }

    if (player.sessionId) {
      setWaiting(true);
      setReadyCount(0);
      setResultsYearEnd({ step: 'waiting', readyCount: 0, totalCount: 0, readyTeamIds: [], teams: [] });
      socket.timeout(10000).emit('year:ready', { year: globalYear }, (error, res) => {
        const timer = useGameStore.getState().globalTimer;
        if (timer.currentYear !== globalYear || timer.pendingRefusal !== globalTimer.pendingRefusal) return;
        if (error || !res?.ok) {
          setWaiting(false);
          setResultsYearEnd({ step: null });
          if (res?.error !== 'REFUSAL_REQUIRED') {
            setYearReadyError('Не удалось подтвердить переход. Повторите попытку.');
            setShowYearResultsModal(true);
          }
          return;
        }
        setReadyCount(res.readyCount);
        setTotalCount(res.totalCount);
      });
    } else {
      const nextYear = globalYear + 1;
      resetEventCardsForNewYear(nextYear);
      applyYearTransitionForAllLUs(globalYear);
      advanceToNextYear();
    }
  }, [globalYear, globalTimer.pendingRefusal, socket, showPipelineModal, player.sessionId, setResultsYearEnd]);

  useEffect(() => {
    if (player.sessionId || !showYearResultsModal || resultsTimeRemaining > 0) return;
    confirmNextYear();
  }, [resultsTimeRemaining, showYearResultsModal, connectionStatus]);


  const _applyRefusalLocally = useCallback((refsToRemove, assignLocalScenarios = true) => {
    const st = useGameStore.getState();
    const newOwned = { ...st.gridCells.owned };
    const newAll = { ...st.gridCells.allTeams };
    refsToRemove.forEach(ref => { delete newOwned[ref]; delete newAll[ref]; });

    const WORKS_BY_YEAR = {
      1: ['srr_3d','srr_2d','1pr'], 2: ['srr_3d','srr_2d','1pr'], 3: ['srr_3d','srr_2d','1pr'],
      4: ['srr_3d','srr_2d','1pr','3r'], 5: ['3r'], 6: ['3r'],
      7: ['drilling_5gs','drilling_6gs','drilling_7mzs','testing','mun'],
      8: ['drilling_5gs','drilling_6gs','drilling_7mzs','testing','mun'],
      9: ['drilling_5gs','drilling_6gs','drilling_7mzs','testing','mun'],
      10: ['depression','bsko','ppd','3bs'],
    };
    const year = Math.min(Math.max(st.game.currentYear, 2), 10);
    const works = WORKS_BY_YEAR[year];
    const newScenarios = { ...st.cellScenarios };
    if (assignLocalScenarios) {
      refsToRemove.forEach(ref => {
        newScenarios[ref] = {
          workId: works[Math.floor(Math.random() * works.length)],
          rank: Math.ceil(Math.random() * 3),
          year,
        };
      });
    }

    useGameStore.setState({
      gridCells: { owned: newOwned, allTeams: newAll },
      licenseUnits: { ...st.licenseUnits, current: Object.values(newOwned)[0] || null },
      cellScenarios: newScenarios,
    });
    if (refsToRemove.includes(activeLU?.cellRef)) setActiveLU(null);
    setSelectedLUs(p => p.filter(id => !refsToRemove.includes(id)));
  }, [activeLU?.cellRef]);

  const handleRefusalAccept = useCallback((refsToRemove = [], automatic = false) => {
    if (refusalSubmittingRef.current || refusalFinishedRef.current || !REFUSAL_YEARS.includes(globalYear)) return;
    if (!automatic && (displayedRefusalLeft <= 0 || refsToRemove.length !== requiredRefusalCount)) return;
    refusalSubmittingRef.current = true;
    setRefusalSaving(true);
    setRefusalError('');
    const ownedBefore = Object.keys(useGameStore.getState().gridCells.owned);

    const finish = (released, remaining) => {
      if (player.sessionId && useGameStore.getState().globalTimer.currentYear !== globalYear) return;
      refusalFinishedRef.current = true;
      const removed = remaining
        ? ownedBefore.filter(ref => !remaining.includes(ref))
        : released;
      _applyRefusalLocally(removed, !player.sessionId);
      const remainingRef = remaining?.[0] ?? Object.keys(useGameStore.getState().gridCells.owned)[0];
      stopRefusalTimer();
      setRefusalRefs([]);
      setShowRefusalModal(false);
      setRefusalSaving(false);
      if (globalYear === 3) {
        setShowPostRefusalModal(true);
      } else {
        setPostRefusalGeologyRef(remainingRef ?? '');
      }
    };
    const fail = (message) => {
      refusalSubmittingRef.current = false;
      setRefusalSaving(false);
      setRefusalError(message);
    };

    if (player.sessionId) {
      if (!socket?.connected) {
        fail('Нет соединения с сервером. Повторим сохранение после подключения.');
        return;
      }
      socket.timeout(5000).emit(
        'cell:refusal_release', { cellRefs: refsToRemove, year: globalYear },
        (error, response) => {
          if (error || !response?.ok) {
            socket.timeout(5000).emit('cell:refusal_status', {}, (statusError, status) => {
              if (!statusError && status?.ok && status.remaining.length <= status.keepCount) {
                finish([], status.remaining);
              } else {
                fail('Не удалось сохранить отказ от участков. Повторите попытку.');
              }
            });
            return;
          }
          finish(response.released ?? [], response.remaining);
        },
      );
    } else {
      const ownedRefs = Object.keys(useGameStore.getState().gridCells.owned);
      const released = automatic
        ? (() => {
            const refs = [...ownedRefs];
            const count = Math.max(0, refs.length - (globalYear === 5 ? 1 : 2));
            for (let i = 0; i < count; i++) {
              const j = i + Math.floor(Math.random() * (refs.length - i));
              [refs[i], refs[j]] = [refs[j], refs[i]];
            }
            return refs.slice(0, count);
          })()
        : refsToRemove;
      finish(released, ownedRefs.filter(ref => !released.includes(ref)));
    }
  }, [socket, stopRefusalTimer, globalYear, displayedRefusalLeft, requiredRefusalCount, player.sessionId, _applyRefusalLocally]);

  useEffect(() => {
    if (!inRefusal || !showRefusalModal || displayedRefusalLeft > 0
        || player.sessionId) return;
    const attempt = () => handleRefusalAccept([], true);
    attempt();
    const retry = setInterval(attempt, 2000);
    return () => clearInterval(retry);
  }, [inRefusal, showRefusalModal, displayedRefusalLeft, player.sessionId, globalTimer.pendingRefusal, handleRefusalAccept]);

  const handleCompanyExchange = () => {
    if (!exchangeMyRef || !exchangeCompanyRef || exchangeSubmittingRef.current) return;
    setExchangeError('');
    if (player.sessionId && !socket?.connected) {
      setExchangeError('Нет связи с сервером. Подождите подключения и повторите обмен.');
      return;
    }
    exchangeSubmittingRef.current = true;
    setExchangeSaving(true);
    const st = useGameStore.getState();
    const newOwned = { ...st.gridCells.owned };
    const newAll   = { ...st.gridCells.allTeams };

    // Отдаём свой ЛУ
    delete newOwned[exchangeMyRef];
    delete newAll[exchangeMyRef];

    // В сетевой игре сценарий приходит только от сервера.
    const existingScenario = st.cellScenarios[exchangeCompanyRef];
    const companyScenario = player.sessionId ? null : {
      ...existingScenario,
      workId: '1pr',
      srrWorkId: 'srr_3d',
      rank: existingScenario?.rank ?? Math.ceil(Math.random() * 3),
      year: existingScenario?.year ?? globalYear,
      isCompanyCell: true,
    };

    newOwned[exchangeCompanyRef] = {
      cellRef: exchangeCompanyRef,
      name: `Участок ${exchangeCompanyRef}`,
      ownedByTeamId: player.teamId,
      ownedByTeamName: player.teamName,
      auctionPrice: 0,
      fromCompanyExchange: true,
    };
    newAll[exchangeCompanyRef] = {
      cellRef: exchangeCompanyRef,
      ownedByTeamId: player.teamId,
      ownedByTeamName: player.teamName,
    };

    // Приводим прежний сценарий 2D к условиям переданного участка.
    const cellScenariosUpdate = player.sessionId ? {} : {
      cellScenarios: { ...st.cellScenarios, [exchangeCompanyRef]: companyScenario },
    };

    // Инициализируем прогресс НИР для ячейки компании: колонки заблокированы
    const existingProgress = st.research.progressByLU[exchangeCompanyRef] || defaultProgress();
    const companyProgress = applyCompanyPlotProgress(
      { progressByLU: { [exchangeCompanyRef]: existingProgress } },
      { [exchangeCompanyRef]: newOwned[exchangeCompanyRef] },
    ).progressByLU[exchangeCompanyRef];

    const commitExchange = () => {
      exchangeSubmittingRef.current = false;
      setExchangeSaving(false);
      useGameStore.setState(current => ({
        gridCells: player.sessionId ? current.gridCells : { owned: newOwned, allTeams: newAll },
        licenseUnits: { ...current.licenseUnits,
          current: Object.values(player.sessionId ? current.gridCells.owned : newOwned)[0] || null },
        research: {
          ...current.research,
          progressByLU: {
            ...current.research.progressByLU,
            [exchangeCompanyRef]: companyProgress,
          },
        },
        ...cellScenariosUpdate,
      }));
      if (activeLU?.cellRef === exchangeMyRef) setActiveLU(null);
      setSelectedLUs(p => p.filter(id => id !== exchangeMyRef));
      setExchangeMyRef(null);
      setExchangeCompanyRef(null);
      setShowCompanyExchangeModal(false);
      goToNextYear();
      if (useGameStore.getState().game.currentYear === 3) {
        setShowYearResultsModal(true);
      }
    };

    if (player.sessionId) {
      socket.timeout(10000).emit('cell:company_exchange', {
        releaseRef: exchangeMyRef,
        acquireRef: exchangeCompanyRef,
      }, (error, response) => {
        if (error || !response?.ok) {
          if (!socket.connected) {
            exchangeSubmittingRef.current = false;
            setExchangeSaving(false);
            setExchangeError('Связь прервалась. После подключения проверим результат обмена.');
            return;
          }
          socket.timeout(5000).emit('cell:company_exchange_status', {}, (statusError, status) => {
            if (!statusError && status?.ok && status.decision?.exchange_status === 'accepted'
                && status.decision.release_ref === exchangeMyRef
                && status.decision.acquire_ref === exchangeCompanyRef) {
              socket.emit('request_full_state');
              commitExchange();
              return;
            }
            if (!statusError && status?.ok && status.decision
                && status.decision.exchange_status !== 'pending') {
              socket.emit('request_full_state');
              exchangeSubmittingRef.current = false;
              setExchangeSaving(false);
              setShowCompanyExchangeModal(false);
              goToNextYear();
              if (useGameStore.getState().game.currentYear === 3) setShowYearResultsModal(true);
              return;
            }
            exchangeSubmittingRef.current = false;
            setExchangeSaving(false);
            setExchangeError(response?.error || 'Обмен не подтверждён сервером. Проверьте соединение и повторите попытку.');
          });
          return;
        }
        commitExchange();
      });
    } else {
      commitExchange();
    }
  };

  const handleExchangeDecline = () => {
    if (exchangeSubmittingRef.current) return;
    const finish = () => {
      exchangeSubmittingRef.current = false;
      setExchangeSaving(false);
      setShowPostRefusalModal(false);
      setShowCompanyExchangeModal(false);
      setExchangeError('');
      goToNextYear();
      if (useGameStore.getState().game.currentYear === 3) {
        setShowYearResultsModal(true);
      }
    };
    if (!player.sessionId) { finish(); return; }
    if (!socket?.connected) {
      setExchangeError('Нет связи с сервером. Повторите после подключения.');
      return;
    }
    exchangeSubmittingRef.current = true;
    setExchangeSaving(true);
    socket.timeout(5000).emit('cell:company_exchange_decline', {}, (error, response) => {
      if (!error && response?.ok) { finish(); return; }
      if (!socket.connected) {
        exchangeSubmittingRef.current = false;
        setExchangeSaving(false);
        setExchangeError('Связь прервалась. После подключения проверим результат.');
        return;
      }
      socket.timeout(5000).emit('cell:company_exchange_status', {}, (statusError, status) => {
        if (!statusError && status?.decision?.exchange_status === 'declined') { finish(); return; }
        if (!statusError && status?.decision?.exchange_status === 'accepted') {
          socket.emit('request_full_state');
          finish();
          return;
        }
        exchangeSubmittingRef.current = false;
        setExchangeSaving(false);
        setExchangeError(response?.error || 'Не удалось сохранить решение. Повторите попытку.');
      });
    });
  };

  useEffect(() => {
    if (!companyExchangeRecovery || globalYear !== 3) return;
    const frame = window.requestAnimationFrame(() => {
      useGameStore.setState({ companyExchangeRecovery: null });
      setShowRefusalIntro(false);
      setShowRefusalModal(false);
      setShowCompanyExchangeModal(false);
      if (companyExchangeRecovery === 'pending') {
        setShowPostRefusalModal(true);
      } else {
        setShowPostRefusalModal(false);
        goToNextYear();
        setShowYearResultsModal(true);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [companyExchangeRecovery, globalYear, goToNextYear]);

  useEffect(() => {
    if (postRefusalGeologyRecoveryRef === null || globalYear !== 5) return;
    const frame = window.requestAnimationFrame(() => {
      useGameStore.setState({ postRefusalGeologyRecoveryRef: null });
      setShowRefusalIntro(false);
      setShowRefusalModal(false);
      setPostRefusalGeologyRef(postRefusalGeologyRecoveryRef);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [postRefusalGeologyRecoveryRef, globalYear]);

  const toggleRefusalRef = (cellRef) => {
    if (displayedRefusalLeft <= 0 || refusalSaving) return;
    const keep = globalYear === 5 ? 1 : 2;
    const maxRefusal = Math.max(0, Object.keys(useGameStore.getState().gridCells.owned).length - keep);
    setRefusalRefs(prev => {
      if (prev.includes(cellRef)) return prev.filter(r => r !== cellRef);
      if (prev.length >= maxRefusal) return prev;
      return [...prev, cellRef];
    });
  };


  const ownedLUs = useMemo(() =>
    Object.values(gridCells.owned).map(c => ({
      id: c.cellRef, cellRef: c.cellRef,
      name: c.name?.replace(c.cellRef, getDisplayCellRef(c.cellRef, mapRotation)) || `Участок ${getDisplayCellRef(c.cellRef, mapRotation)}`,
      auctionPrice: c.auctionPrice || 0,
    })),
    [gridCells.owned, mapRotation]);

  // Виды работ берём из конфигурации сессии (правится в админке), иначе — дефолт.
  const researchWorks = useMemo(
    () => normalizeResearchConfig(player.sessionConfig?.researchConfig),
    [player.sessionConfig?.researchConfig]
  );

  const getProgress = useCallback((luId) => research.progressByLU[luId] || defaultProgress(), [research.progressByLU]);

  const allMobilized = useMemo(() => {
    const s = new Set();
    Object.values(research.progressByLU).forEach(p => (p.mobilizedColumns || []).forEach(c => s.add(c)));
    return s;
  }, [research.progressByLU]);

  const colStatus = useCallback((colId, luId) => {
    const mob = MOBILIZATION_WORKS.find(w => w.id === colId);
    if (!mob) return { ok: false, reason: 'Не найден' };
    if (!isColActiveThisYear(colId, globalYear))
      return { ok: false, reason: mob.years?.length ? `Доступен в годы: ${mob.years.join(', ')}` : 'Не в этом году' };
    if (mob.dependency && !allMobilized.has(mob.dependency)) {
      const dep = MOBILIZATION_WORKS.find(w => w.id === mob.dependency);
      return { ok: false, reason: `Требует: ${dep?.name || mob.dependency}` };
    }
    const prog = getProgress(luId);
    if ((prog.blockedColumns || []).includes(colId))
      return { ok: false, reason: prog.companyCompletedWorks?.includes(colId)
        ? 'Уже выполнено нефтяной компанией'
        : prog.companyCompletedWorks && colId === 'srr_2d'
          ? 'СРР 3D уже выполнены нефтяной компанией'
          : 'Заблокирован (события ≥ 0 в прошлом)' };
    const chosenThisYear = prog.columnsByYear?.[globalYear];
    if (chosenThisYear && chosenThisYear !== colId) {
      const lw = MOBILIZATION_WORKS.find(w => w.id === chosenThisYear);
      return { ok: false, reason: `В году ${globalYear} уже выбран: ${lw?.name || chosenThisYear}` };
    }
    const usedByOther = Object.entries(research.progressByLU).some(
      ([id, p]) => id !== luId && !selectedLUs.includes(id) && p.columnsByYear?.[globalYear] === colId
    );
    if (usedByOther && chosenThisYear !== colId) return { ok: false, reason: `Столбец уже используется другим участком в ${globalYear} году` };

    // Ограничения для лет 6–8: из группы A (5ГС/6ГС/7МЗС) — макс 2 в году, из группы B (ППД/МУН) — макс 1 за всю игру
    if (DRILLING_GROUP_A.includes(colId) || DRILLING_GROUP_B.includes(colId)) {
      const activeThisYear = Object.values(research.progressByLU)
        .map(p => p.columnsByYear?.[globalYear])
        .filter(Boolean);
      if (DRILLING_GROUP_A.includes(colId)) {
        const activeA = activeThisYear.filter(c => DRILLING_GROUP_A.includes(c));
        const alreadyChosen = prog.columnsByYear?.[globalYear] === colId;
        if (!alreadyChosen && activeA.length >= 2 && !activeA.includes(colId))
          return { ok: false, reason: 'Уже выбраны 2 из 3 типов бурения в этом году' };
      }
      if (DRILLING_GROUP_B.includes(colId)) {
        // Проверяем все годы 6–8, а не только текущий
        const activeBAllYears = Object.values(research.progressByLU)
          .flatMap(p => Object.entries(p.columnsByYear || {})
            .filter(([yr]) => [6, 7, 8].includes(Number(yr)))
            .map(([, col]) => col))
          .filter(c => DRILLING_GROUP_B.includes(c));
        const alreadyChosenThisYear = prog.columnsByYear?.[globalYear] === colId;
        if (!alreadyChosenThisYear && activeBAllYears.length >= 1 && !activeBAllYears.includes(colId))
          return { ok: false, reason: 'Тип тестирования уже выбран на другом году (6–8)' };
      }
    }

    const usedBefore = Object.values(prog.columnsByYear || {}).includes(colId);
    return { ok: true, reason: '', repeatable: usedBefore };
  }, [globalYear, allMobilized, getProgress, research.progressByLU, selectedLUs]);

  const isLUDone = useCallback((luId) => {
    return isResearchDoneForYear(getProgress(luId), globalYear);
  }, [getProgress, globalYear]);
  const selectionHasPurchases = hasResearchPurchasesForSelection(research, globalYear, selectedLUs);

  const resetSelection = () => updateSelectionDraft(() => ({
    selectedLUs: [], selectedCol: null, activeLURef: null,
  }));


  const toggleLU = (lu) => {
    if (confirmPending || selectionHasPurchases) return;
    const already = selectedLUs.includes(lu.cellRef);
    if (!already && selectedCol) return;
    if (!already && isLUDone(lu.cellRef)) return;
    updateSelectionDraft(current => {
      const next = already
        ? current.selectedLUs.filter(id => id !== lu.cellRef)
        : [...current.selectedLUs, lu.cellRef];
      return {
        ...current,
        selectedLUs: next,
        selectedCol: next.length ? current.selectedCol : null,
        activeLURef: next.includes(lu.cellRef) ? lu.cellRef : next[0] ?? null,
      };
    });
  };

  const handleColClick = (mob) => {
    if (confirmPending || selectionHasPurchases) return;
    if (selectedLUs.length === 0) return;
    if (!isColActiveThisYear(mob.id, globalYear)) return;

    const valid = selectedLUs.filter(luId => colStatus(mob.id, luId).ok);
    if (valid.length === 0) return;

    updateSelectionDraft(current => ({
      ...current,
      selectedLUs: valid,
      selectedCol: current.selectedCol === mob.id ? null : mob.id,
      activeLURef: valid.includes(current.activeLURef) ? current.activeLURef : valid[0] ?? null,
    }));
  };


  const openPurchaseModal = (work, mob) => {
    if (confirmPending) return;
    if (!isColActiveThisYear(mob.id, globalYear)) return;
    setPurchaseError('');

    if (selectedLUs.length > 0 && selectedCol === mob.id) {
      const cellKey = `${work.id}-${mob.id}`;
      const toBuy = selectedLUs.filter(luId => {
        const s = colStatus(mob.id, luId);
        return s.ok && !getProgress(luId).purchasedCells?.[cellKey];
      });
      if (toBuy.length === 0) return;
      const breakdown = toBuy.map(luId => {
        const needsMob = !(getProgress(luId).mobilizedColumns || []).includes(mob.id);
        return { luId, needsMob, cost: work.cost + (needsMob ? mob.cost : 0) };
      });
      setPurchaseModal({ work, mob, cellKey, multi: true, toBuy, breakdown, total: breakdown.reduce((s, x) => s + x.cost, 0) });
      return;
    }
    if (!activeLU) return;
    const luId = activeLU.cellRef;
    const s = colStatus(mob.id, luId);
    if (!s.ok) return;
    const cellKey = `${work.id}-${mob.id}`;
    const prog = getProgress(luId);
    if (prog.purchasedCells?.[cellKey]) return;
    const needsMob = !(prog.mobilizedColumns || []).includes(mob.id);
    setPurchaseModal({ work, mob, cellKey, multi: false, luId, needsMob, total: work.cost + (needsMob ? mob.cost : 0) });
  };

  const confirmPurchase = () => {
    if (!purchaseModal || purchasePendingRef.current) return;
    const { work, mob, cellKey, total } = purchaseModal;
    if (player.budget < total) return;
    const breakdown = purchaseModal.multi
      ? purchaseModal.breakdown
      : [{ luId: purchaseModal.luId, needsMob: purchaseModal.needsMob, cost: total }];
    const purchases = breakdown.map(({ luId, needsMob, cost }) => ({
      luId, workId: work.id, workName: work.name, mobId: mob.id, mobName: mob.name,
      needsMob, cost, year: globalYear,
    }));

    const applyPurchase = (serverBudget, chargedPurchases = purchases) => {
      useGameStore.setState(st => {
        const progressByLU = { ...st.research.progressByLU };
        chargedPurchases.forEach(({ luId, needsMob, cost }) => {
          const progress = progressByLU[luId] || defaultProgress();
          if (progress.purchasedCells?.[cellKey]) return;
          const rate = work.successRates[mob.id] || 0;
          const newRate = Math.min((progress.successRates?.[mob.id] || 0) + rate, 95);
          const researchWork = makeResearchWork(work, mob, cellKey, cost, needsMob, rate);
          progressByLU[luId] = mergePurchase(progress, mob, cellKey, researchWork, newRate, needsMob);
        });
        return {
          player: { ...st.player, budget: serverBudget ?? st.player.budget - total },
          research: { ...st.research, progressByLU },
        };
      });
      setPurchaseModal(null);
    };

    if (!player.sessionId) {
      applyPurchase(null);
      return;
    }
    if (!socket?.connected) {
      setPurchaseError('Дождитесь подключения к серверу и повторите покупку.');
      return;
    }

    setPurchaseError('');
    purchasePendingRef.current = true;
    setPurchasePending(true);
    socket.timeout(10000).emit('research:purchase', { purchases, totalCost: total }, (error, response) => {
      purchasePendingRef.current = false;
      setPurchasePending(false);
      if (error || !response?.ok) {
        const staleState = ['NOT_OWNED', 'SINGLE_PLOT_REQUIRED', 'RESEARCH_COLUMN_ALREADY_SELECTED', 'RESEARCH_ALREADY_FINISHED', 'RESEARCH_ALREADY_SUCCESSFUL', 'RESEARCH_PHASE_MISMATCH']
          .includes(response?.error);
        if (staleState) socket.emit('request_full_state');
        setPurchaseError(error ? 'Не удалось подтвердить покупку. Повторите попытку.'
          : response?.error === 'RESEARCH_ALREADY_SUCCESSFUL' ? 'Этот вид работ уже успешно выполнен на участке и повторно недоступен.'
          : staleState ? 'Состояние исследований изменилось. Данные обновляются — повторите действие после синхронизации.'
            : response?.error === 'INSUFFICIENT_FUNDS' ? 'Недостаточно средств для покупки.'
              : response?.error || 'Не удалось списать бюджет');
        return;
      }
      const chargedPurchases = response.charges || purchases;
      applyPurchase(response.newBudget, chargedPurchases);
      chargedPurchases.forEach(({ luId }) =>
        persistResearchProgress(luId, useGameStore.getState().research.progressByLU[luId]));
      if (chargedPurchases.length !== purchases.length
          || chargedPurchases.some((charge, index) => charge.cost !== purchases[index]?.cost)) {
        socket.emit('request_full_state');
      }
    });
  };

  const confirmResearchForLUs = (luIds, columnByLU) => {
    if (confirmPending) return;
    if (!luIds.length || luIds.some(luId => !columnByLU[luId]
      || !(getProgress(luId).purchasedWorksByYear?.[globalYear] || []).length)) return;
    setConfirmError('');
    const updProg = { ...useGameStore.getState().research.progressByLU };
    luIds.forEach(luId => {
      const p = updProg[luId] || defaultProgress();
      updProg[luId] = {
        ...p,
        columnsByYear: { ...(p.columnsByYear || {}), [globalYear]: columnByLU[luId] },
        completedYears: [...new Set([...(p.completedYears || []), globalYear])],
      };
    });
    const finish = () => {
      useGameStore.setState(st => {
        const progressByLU = { ...st.research.progressByLU };
        luIds.forEach(luId => {
          const current = progressByLU[luId] || defaultProgress();
          progressByLU[luId] = {
            ...current,
            columnsByYear: { ...(current.columnsByYear || {}), [globalYear]: columnByLU[luId] },
            completedYears: [...new Set([...(current.completedYears || []), globalYear])],
          };
        });
        return { research: { ...st.research, progressByLU } };
      });
      resetSelection();
    };
    if (!player.sessionId) { finish(); return; }
    if (!getSocket()?.connected) {
      setConfirmError('Нет связи с сервером. Выбор сохранён, подтвердите его после подключения.');
      return;
    }
    setConfirmPending(true);
    Promise.all(luIds.map(luId => persistResearchProgress(luId, updProg[luId])))
      .then(responses => {
        if (responses.some(response => !response?.ok)) {
          setConfirmError('Не удалось подтвердить НИРы на сервере. Выбор сохранён, повторите попытку.');
          return;
        }
        finish();
      })
      .catch(() => setConfirmError('Не удалось подтвердить НИРы на сервере. Выбор сохранён, повторите попытку.'))
      .finally(() => setConfirmPending(false));
  };

  const confirmSession = () => {
    if (!selectedCol || selectedLUs.length === 0) {
      if (!selectionHasPurchases) resetSelection();
      return;
    }
    confirmResearchForLUs(selectedLUs, Object.fromEntries(selectedLUs.map(luId => [luId, selectedCol])));
  };

  const skipResearch = () => {
    if (confirmPending || selectionHasPurchases) return;
    if (selectedLUs.length === 0) return;
    const skippable = selectedLUs.filter(luId =>
      (getProgress(luId).purchasedWorksByYear?.[globalYear] || []).length === 0
    );
    if (skippable.length === 0) return;
    skippable.forEach(luId => markYearSkippedForLU?.(luId, globalYear));
    skippable.forEach(luId => persistResearchProgress(
      luId, useGameStore.getState().research.progressByLU[luId]
    ));
    const remaining = selectedLUs.filter(id => !skippable.includes(id));
    if (remaining.length === 0) { resetSelection(); }
    else {
      setSelectedLUs(remaining);
      if (skippable.includes(activeLU?.cellRef)) setActiveLU(ownedLUs.find(l => l.cellRef === remaining[0]) || null);
    }
  };


  const makeResearchWork = (work, mob, cellKey, cost, needsMob, rate) => ({
    id: cellKey, name: `${work.name} | ${mob.name}`, baseCost: cost,
    successRates: { [mob.id]: rate }, workType: work.id, mobilizationType: mob.id,
    metadata: { cellKey, workCost: work.cost, mobilizationCost: needsMob ? mob.cost : 0, successRate: rate, year: globalYear },
  });

  const mergePurchase = (prog, mob, cellKey, rw, newRate, needsMob) => {
    const year = globalYear;
    return {
      ...prog,
      mobilizedColumns: needsMob ? [...new Set([...(prog.mobilizedColumns || []), mob.id])] : (prog.mobilizedColumns || []),
      mobilizedColumnsByYear: needsMob ? appendToYearArr(prog.mobilizedColumnsByYear, year, mob.id) : (prog.mobilizedColumnsByYear || {}),
      columnsByYear: { ...(prog.columnsByYear || {}), [year]: mob.id },
      purchasedWorks: [...(prog.purchasedWorks || []), rw],
      purchasedWorksByYear: appendToYearArr(prog.purchasedWorksByYear, year, rw),
      purchasedCells: { ...(prog.purchasedCells || {}), [cellKey]: { ...rw, successRate: rw.metadata.successRate } },
      purchasedCellsByYear: appendToYearMap(prog.purchasedCellsByYear, year, cellKey, { ...rw, successRate: rw.metadata.successRate }),
      successRates: { ...(prog.successRates || {}), [mob.id]: newRate },
      successRatesByYear: appendRateToYear(prog.successRatesByYear, prog.successRatesByYear?.[year], year, mob.id, newRate),
      totalSpent: (prog.totalSpent || 0) + rw.baseCost,
      spentByYear: { ...(prog.spentByYear || {}), [year]: (prog.spentByYear?.[year] || 0) + rw.baseCost },
    };
  };

  const appendToYearArr = (obj, year, item) => { const o = obj || {}; return { ...o, [year]: [...(o[year] || []), item] }; };
  const appendToYearMap = (obj, year, key, val) => { const o = obj || {}; return { ...o, [year]: { ...(o[year] || {}), [key]: val } }; };
  const appendRateToYear = (byYear, cur, year, colId, rate) => { const o = byYear || {}; return { ...o, [year]: { ...(cur || {}), [colId]: rate } }; };


  const totalSpent =
    Object.values(research.progressByLU).reduce((s, p) => s + (p.totalSpent || 0), 0) +
    (fieldWork.totalSpent || 0) +
    (events.totalMoneySpent || 0) +
    (licenseUnits?.owned ?? []).reduce((s, lu) => s + (lu.cost || 0), 0) +
    Object.values(gridCells?.owned ?? {}).reduce((s, c) => s + (c.auctionPrice || 0), 0);


  const ROWS = ['A','B','C','D','E','F','G','H','I','J'];
  const COLS = [1,2,3,4,5,6,7,8,9,10];
  const sceneImages = useMemo(() => {
    const map = {};
    for (const row of ROWS) {
      for (const col of COLS) {
        const cellRef = `${row}${col}`;
        if (gridCells.owned[cellRef]) {
          const img = getLastSuccessfulSceneImage(cellRef, fieldWork.selectionsByLU?.[cellRef], events, globalYear);
          if (img) {
            map[cellRef] = img;
          } else {
            // Участок получен от материнской компании — показываем сценарий до начала полевых работ
            const scenario = cellScenarios[cellRef];
            if (scenario?.workId) {
              const scenNum = getScenario(cellRef) ?? 0;
              const maxRows = WORK_SCENE_MAP[scenario.workId]?.rows ?? 3;
              const rank = Math.min(scenario.rank ?? 1, maxRows);
              const img2 = resolveSceneImage(scenNum, scenario.workId, rank, 'к');
              if (img2) map[cellRef] = img2;
            }
          }
        } else if (otherTeamsScene[cellRef]) {
          const scene = otherTeamsScene[cellRef];
          const img = getSceneImageFromMeta(cellRef, scene.metaByYear, scene.evScoreByYear);
          if (img) map[cellRef] = img;
        } else {
          const scenario = cellScenarios[cellRef];
          if (scenario) {
            const scenNum = getScenario(cellRef) ?? 0;
            const rawRank = scenNum <= 1 ? 1 : scenNum <= 3 ? 2 : 3;
            const maxRows = WORK_SCENE_MAP[scenario.workId]?.rows ?? 3;
            const rank = Math.min(rawRank, maxRows);
            const img = resolveSceneImage(scenNum, scenario.workId, rank, 'к');
            if (img) map[cellRef] = img;
          }
        }
      }
    }
    return map;
  }, [gridCells.owned, fieldWork.selectionsByLU, events, globalYear, otherTeamsScene, cellScenarios]);

  const getResultsTimerColor = () => {
    if (resultsTimeRemaining <= 10) return { bg: '#ffebee', border: '#c62828', text: '#c62828' };
    if (resultsTimeRemaining <= 30) return { bg: '#fff3e0', border: '#ff9800', text: '#ff9800' };
    if (resultsTimeRemaining <= 60) return { bg: '#fff8e1', border: '#fbc02d', text: '#f57f17' };
    return { bg: '#e3f2fd', border: '#1565c0', text: '#1565c0' };
  };


  const activeProg = activeLU ? getProgress(activeLU.cellRef) : null;
  const multiMode = selectedLUs.length > 0;
  const selectedPurchaseCount = selectedLUs.reduce(
    (count, luId) => count + (getProgress(luId).purchasedWorksByYear?.[globalYear] || []).length, 0
  );
  const canConfirmSession = !!selectedCol && selectedPurchaseCount > 0 && selectedLUs.every(
    luId => (getProgress(luId).purchasedWorksByYear?.[globalYear] || []).length > 0
  );
  const canSkipAny = !selectionHasPurchases && selectedLUs.some(luId =>
    (getProgress(luId).purchasedWorksByYear?.[globalYear] || []).length === 0);
  const previouslyPurchasedLUs = ownedLUs.filter(lu => {
    const progress = getProgress(lu.cellRef);
    return !isLUDone(lu.cellRef)
      && (progress.purchasedWorksByYear?.[globalYear] || []).length > 0
      && !!progress.columnsByYear?.[globalYear]
      && !selectedLUs.includes(lu.cellRef);
  });

  const allLUsDoneThisYear = useMemo(() => {
    if (ownedLUs.length === 0) return false;
    return ownedLUs.every(lu => isLUDone(lu.cellRef));
  }, [ownedLUs, isLUDone]);

  const colRateActive = useCallback((colId) => {
    const targetProgs = multiMode && selectedLUs.length > 0
      ? selectedLUs.map(id => research.progressByLU[id] || defaultProgress())
      : activeProg ? [activeProg] : [];

    if (targetProgs.length === 0) return 0;

    let maxRate = 0;
    targetProgs.forEach(prog => {
      let sum = 0;
      Object.values(prog.purchasedCells || {}).forEach(c => {
        if (c.mobilizationType === colId) sum += (c.successRate || 0);
      });
      maxRate = Math.max(maxRate, Math.min(sum, 95));
    });
    return maxRate;
  }, [multiMode, selectedLUs, activeProg, research.progressByLU]);


  return (
    <div className={styles.researchPanel}>

      {inRefusal
        ? <GlobalTimer
            label="Время на решение"
            valueOverride={fmt(displayedRefusalLeft)}
            subtitleOverride={`Отказ от участка (год ${globalYear})`}
            forceWarning
          />
        : <GlobalTimer
            finishedLabel="Ход завершён"
            finishedText="Исследования завершены"
          />
      }

      <div className={styles.researchMapControls}>
        <button className={`${styles.researchControlBtn} ${styles.researchBackBtn}`} onClick={onBack}>← Назад</button>
        <button className={`${styles.researchControlBtn} ${styles.researchBackBtn}`} onClick={onMenu}>В меню</button>
        <button
          className={`${styles.researchControlBtn} ${styles.researchNextBtn}`}
          onClick={allLUsDoneThisYear ? onComplete : undefined}
          disabled={!allLUsDoneThisYear}
          title={!allLUsDoneThisYear ? 'Завершите или пропустите НИРы для всех участков' : ''}
          style={!allLUsDoneThisYear ? { opacity: 0.45, cursor: 'not-allowed' } : {}}
        >
          {allLUsDoneThisYear ? 'Далее — К зоне событий' : `Осталось: ${ownedLUs.filter(lu => !isLUDone(lu.cellRef)).length} уч.`}
        </button>
      </div>

      <div className={styles.researchHeader}>
        <h2>Научные исследования</h2>

        {ownedLUs.length === 0 ? (
          <div style={{ padding: '1rem', background: '#ffebee', borderRadius: 8, border: '2px solid #c62828' }}>
            <span style={{ color: '#c62828', fontWeight: 700 }}>Нет купленных участков. Вернитесь на карту.</span>
          </div>
        ) : (
          <div style={{ width: '100%' }}>
            <div style={{ marginBottom: '0.5rem', fontWeight: 700, color: '#333' }}>
              {!multiMode
                ? 'Шаг 1 — Выберите лицензионные участки ниже'
                : !selectedCol
                  ? <>Шаг 2 — Выберите столбец (клик по заголовку таблицы)<span className={styles.stepArrow}></span></>
                  : 'Шаг 3 — Кликайте по ячейкам и подтвердите'}
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
              {ownedLUs.map(lu => {
                const prog = getProgress(lu.cellRef);
                const inGroup = selectedLUs.includes(lu.cellRef);
                const done = isLUDone(lu.cellRef) && !inGroup;
                const skipped = (prog.skippedYears || []).includes(globalYear);
                const blocked = prog.blockedColumns || [];
                const nirCount = (prog.purchasedWorksByYear?.[globalYear] || []).length;
                const prevYear = globalYear - 1;
                const evScore = events?.historyByYear?.[prevYear]?.lineScores?.[lu.cellRef] ?? events?.lineScores?.[lu.cellRef] ?? null;
                const prevColId = prevYear > 0 ? prog.columnsByYear?.[prevYear] : null;
                const prevColName = prevColId ? MOBILIZATION_WORKS.find(w => w.id === prevColId)?.name : null;

                return (
                  <div
                    key={lu.cellRef}
                    onClick={() => !done && toggleLU(lu)}
                    className={`${styles.luCard} ${inGroup ? styles.luCardActive : ''} ${done && !inGroup ? styles.luCardDone : ''}`}
                    title={inGroup && selectionHasPurchases ? 'После покупки НИР выбор фиксируется. Подтвердите НИРы, чтобы завершить.' : undefined}
                  >
                    <div className={styles.luCardName}>{inGroup && '✓ '}{lu.name}</div>
                    {done && (
                      <span
                        className={styles.luBadge}
                        style={{ color: skipped ? '#e65100' : '#2fa394', background: skipped ? '#fff3e0' : '#e8f5f3' }}
                      >
                        {skipped ? 'Пропущен' : 'Использован'} (год {globalYear})
                      </span>
                    )}
                    {prevColName && evScore !== null && prevYear > 0 && (
                      <div className={styles.luCardScore} style={{ color: evScore >= 0 ? (inGroup ? 'rgba(255,255,255,.85)' : '#2e7d32') : (inGroup ? 'rgba(255,220,200,1)' : '#c62828') }}>
                        {evScore >= 0 ? `+${evScore}` : evScore} по «{prevColName}»{evScore < 0 ? ' ↺' : ''}
                      </div>
                    )}
                    {nirCount > 0 && <div className={styles.luCardNir}>{nirCount} НИР куплено</div>}
                    {prog.companyCompletedWorks?.length > 0 && (
                      <div className={styles.luCardNir}>Компания выполнила: СРР 3D, 1ПО</div>
                    )}
                    {blocked.some(c => !prog.companyCompletedWorks?.includes(c) && !(prog.companyCompletedWorks && c === 'srr_2d')) && (
                      <div className={styles.luCardBlocked} style={{ color: inGroup ? 'rgba(255,255,255,.6)' : '#999' }}>
                        Заблок.: {blocked.filter(c => !prog.companyCompletedWorks?.includes(c) && !(prog.companyCompletedWorks && c === 'srr_2d')).map(c => MOBILIZATION_WORKS.find(w => w.id === c)?.name || c).join(', ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {multiMode && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8, alignItems: 'center' }}>
                {canConfirmSession && (
                  <button onClick={confirmSession} disabled={confirmPending} style={{ padding: '8px 18px', background: 'linear-gradient(135deg,#2fa394,#1a7a6e)', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 800, cursor: confirmPending ? 'wait' : 'pointer', fontSize: '0.9rem' }}>
                    {confirmPending ? 'Подтверждаем...' : `✓ Подтвердить НИРы (${selectedPurchaseCount}) — завершить`}
                  </button>
                )}
                {canSkipAny && (
                  <button onClick={skipResearch} style={{ padding: '8px 16px', background: '#fff', color: '#e53935', border: '2px solid #e53935', borderRadius: 8, fontWeight: 700, cursor: 'pointer', fontSize: '0.88rem' }}>
                    Отказаться от исследований
                  </button>
                )}
                {confirmError && <span role="alert" style={{ color: '#c62828', fontWeight: 600 }}>{confirmError}</span>}
                {selectionHasPurchases && !confirmError && <span style={{ color: '#47606b', fontSize: '0.85rem' }}>Выбор НИР зафиксирован после покупки. Завершите его подтверждением.</span>}
              </div>
            )}

            {!multiMode && previouslyPurchasedLUs.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <button
                  onClick={() => confirmResearchForLUs(
                    previouslyPurchasedLUs.map(lu => lu.cellRef),
                    Object.fromEntries(previouslyPurchasedLUs.map(lu => [
                      lu.cellRef, getProgress(lu.cellRef).columnsByYear[globalYear],
                    ]))
                  )}
                  disabled={confirmPending}
                  style={{ padding: '8px 18px', background: 'linear-gradient(135deg,#2fa394,#1a7a6e)', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 800, cursor: confirmPending ? 'wait' : 'pointer', fontSize: '0.9rem' }}
                >
                  {confirmPending ? 'Подтверждаем...' : `✓ Подтвердить уже купленные НИРы (${previouslyPurchasedLUs.length} уч.)`}
                </button>
                {confirmError && <span role="alert" style={{ marginLeft: 10, color: '#c62828', fontWeight: 600 }}>{confirmError}</span>}
              </div>
            )}

            {!multiMode && !activeLU && !allLUsDoneThisYear && ownedLUs.length > 0 && (
              <div style={{ padding: '6px 12px', background: '#fff3e0', borderRadius: 7, border: '1px solid #ffe082', color: '#e65100', fontSize: '0.85rem', marginTop: 4 }}>
                <strong>Не все участки обработаны:</strong>{' '}
                {ownedLUs.filter(lu => !isLUDone(lu.cellRef)).map(lu => lu.name).join(', ')}
              </div>
            )}

          </div>
        )}

        <div className={styles.luBudgetSection}>
          <BudgetBar
            budget={player.budget}
            spent={totalSpent}
            phaseSpent={Object.values(research.progressByLU).reduce((s, p) => s + (p.spentByYear?.[globalYear] || 0), 0)}
            theme="light"
          />
        </div>

        {(multiMode || activeLU) && (() => {
          const targetLUIds = multiMode ? selectedLUs : [activeLU?.cellRef].filter(Boolean);
          const activeColId = selectedCol
            || (activeLU ? getProgress(activeLU.cellRef).columnsByYear?.[globalYear] : null);

          if (!activeColId || targetLUIds.length === 0) return null;

          const mob = MOBILIZATION_WORKS.find(m => m.id === activeColId);
          if (!mob) return null;

          const items = targetLUIds.map(luId => {
            const prog = getProgress(luId);
            let sum = 0;
            Object.values(prog.purchasedCells || {}).forEach(c => {
              if (c.mobilizationType === activeColId) sum += (c.successRate || 0);
            });
            const rate = Math.min(sum, 95);
            const luName = ownedLUs.find(l => l.cellRef === luId)?.name || displayCellRef(luId);
            return { luId, luName, rate };
          });

          const hasPurchases = items.some(i => i.rate > 0);
          if (!hasPurchases) return null;

          return (
            <div style={{
              marginTop: 10, padding: '8px 14px', background: '#e8f5e9',
              borderRadius: 8, border: '1px solid #a5d6a7',
              display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap',
            }}>
              <span style={{ fontSize: '0.78rem', color: '#888', fontWeight: 500, whiteSpace: 'nowrap' }}>
                {mob.name}
              </span>
              <span style={{ fontSize: '0.85rem', color: '#555' }}>
                {items.map(i => i.luName).join(', ')}
              </span>
              <span style={{ fontSize: '0.85rem', color: '#555' }}>
                Успешность
              </span>

              <span style={{
                fontSize: '1.2rem', fontWeight: 800, lineHeight: 1,
                color: (() => {
                  const maxRate = Math.max(...items.map(i => i.rate));
                  return maxRate >= 60 ? '#2e7d32' : maxRate >= 40 ? '#f9a825' : maxRate > 0 ? '#c62828' : '#bbb';
                })(),
              }}>
                {items[0]?.rate > 0 ? `${items[0].rate}%` : '—'}
              </span>
            </div>
          );
        })()}
      </div>

      <div className={styles.roundIndicator}>
        <div className={styles.yearInfo}>
          <span className={styles.yearLabel}>Год:</span>
          <span className={styles.yearValue}>{globalYear}</span>
          <span style={{ color: '#fff', fontSize: '0.85rem', marginLeft: 8, opacity: .85 }}>{iterLabel(globalYear)}</span>
        </div>
        {!player.sessionId && <button
          onClick={() => setShowYearConfirm(true)}
          disabled={inRefusal || timeRemaining <= 0 || globalYear >= 10}
          className={styles.skipYearBtn}
          style={{
            marginLeft: 15, padding: '4px 12px',
            background: 'transparent',
            color: (!inRefusal && timeRemaining > 0) ? '#78909c' : '#ccc',
            border: `1px solid ${(!inRefusal && timeRemaining > 0) ? '#b0bec5' : '#ccc'}`,
            borderRadius: 5, cursor: 'pointer', fontWeight: 400, fontSize: '0.82rem',
          }}
        >
          Завершить год
        </button>}
      </div>

      <div className={styles.groupLegend}>
        <div className={styles.legendItem}>
          <span className={styles.legendColor} style={{ background: '#757575' }} />
          <span className={styles.legendText}>Сейсморазведка</span>
        </div>
        <div className={styles.legendItem}>
          <span className={styles.legendColor} style={{ background: '#f4511e' }} />
          <span className={styles.legendText}>Поисково-разведочное бурение</span>
        </div>
        <div className={styles.legendItem}>
          <span className={styles.legendColor} style={{ background: '#8d6e63' }} />
          <span className={styles.legendText}>Проектирование разработки</span>
        </div>
        <div className={styles.legendItem}>
          <span className={styles.legendColor} style={{ background: '#1976d2' }} />
          <span className={styles.legendText}>Управление разработкой</span>
        </div>
      </div>

      <div className={styles.researchTableContainer}>
        <div className={styles.researchTableScroll}>
          <table className={`${styles.researchTable} ${styles.battleship}`}>
            <thead>
              <tr>
                <th className={styles.colWorkName}>Вид работ</th>
                <th className={styles.colCost}>Стоимость</th>
                {MOBILIZATION_WORKS.map((mob) => {
                  const { cls, label, ids } = getColGroup(mob.id);
                  const isFirstInGroup = ids[0] === mob.id;
                  const active = isColActiveThisYear(mob.id, globalYear);
                  const isSelected = multiMode && selectedCol === mob.id;
                  const hasDep = mob.dependency && !allMobilized.has(mob.dependency);

                  const blockedForActive = activeLU && !multiMode
                    ? (getProgress(activeLU.cellRef).blockedColumns || []).includes(mob.id)
                    : false;
                  const repeatableForActive = activeLU && !multiMode && !blockedForActive
                    ? Object.values(getProgress(activeLU.cellRef).columnsByYear || {}).includes(mob.id)
                    : false;

                  const blockedCount = multiMode
                    ? selectedLUs.filter(id => (getProgress(id).blockedColumns || []).includes(mob.id)).length
                    : 0;
                  const validCount = multiMode
                    ? selectedLUs.filter(id => colStatus(mob.id, id).ok).length
                    : 0;
                  const noneValid = multiMode && selectedLUs.length > 0 && validCount === 0;

                  const takenByOther = active && Object.entries(research.progressByLU).some(
                    ([id, p]) => !selectedLUs.includes(id) && p.columnsByYear?.[globalYear] === mob.id
                  );

                  const fullyDisabled = !active || hasDep || takenByOther
                    || (blockedForActive && !multiMode)
                    || (noneValid && multiMode);

                  const clickable = multiMode && !selectionHasPurchases && active && !noneValid && !hasDep && !takenByOther;

                  let hClass = `${styles[cls] || ''}`;
                  if (!active) {
                    hClass += ` ${styles.colYearInactive}`;
                  } else if (isSelected) {
                    hClass += ` ${styles.mobilized}`;
                  } else if (takenByOther || (blockedForActive && !multiMode) || (noneValid && multiMode)) {
                    hClass += ` ${styles.locked}`;
                  } else {
                    hClass += ` ${styles.available}`;
                  }

                  return (
                    <th key={mob.id} className={`${styles.colMob} ${hClass}`}
                      onClick={() => clickable && handleColClick(mob)}
                      style={{
                        cursor: clickable ? 'pointer' : 'default',
                        outline: isSelected ? '3px solid #ff9800' : 'none',
                        outlineOffset: '-3px',
                        filter: !active ? 'grayscale(1)' : 'none',
                        opacity: !active ? 0.4 : fullyDisabled ? 0.45 : 1,
                      }}
                      title={
                        selectionHasPurchases ? 'После покупки НИР выбор фиксируется. Подтвердите НИРы, чтобы завершить.'
                          : !active ? `Доступен в годы: ${mob.years?.join(', ') || '—'}`
                          : isSelected ? 'Выбран — повторный клик снимает'
                            : hasDep ? `Требует: ${MOBILIZATION_WORKS.find(w => w.id === mob.dependency)?.name}`
                              // : takenByOther ? `Занят другим участком в ${globalYear} году`
                                : blockedForActive ? 'Заблокирован (события ≥ 0)'
                                  : noneValid && multiMode ? 'Недоступен для всех выбранных участков'
                                    : repeatableForActive ? '↺ Доступен повторно (события < 0)'
                                      : clickable ? 'Нажмите для выбора' : ''
                      }
                    >
                      {isFirstInGroup && <div className={styles.groupHeader}>{label}</div>}
                      <div className={styles.mobHeader}>
                        <span className={styles.mobName}>{mob.name}</span>
                        <span className={styles.mobCost}>{mob.cost} млн</span>
                        <span className={styles.mobYears}>{mob.years?.length ? `Годы: ${mob.years.join(', ')}` : ''}</span>
                        {!active && <span className={styles.mobLocked}>Не в этом году</span>}
                        {active && hasDep && <span className={styles.mobLocked}>Требует зависимость</span>}
                        {active && takenByOther && <span className={styles.mobLocked} style={{ color: '#ffffff' }}>Занят в {globalYear}г</span>}
                        {active && blockedForActive && !multiMode && <span className={styles.mobLocked} style={{ color: '#bdbdbd' }}>Заблокирован</span>}
                        {active && repeatableForActive && !multiMode && <span className={styles.mobLocked} style={{ color: '#ff9800' }}>↺ Повтор</span>}
                        {active && multiMode && blockedCount > 0 && !noneValid && <span className={styles.mobLocked} style={{ color: '#ffccbc' }}>{blockedCount} заблок.</span>}
                        {active && noneValid && multiMode && <span className={styles.mobLocked} style={{ color: '#bdbdbd' }}>Недоступен</span>}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {researchWorks.map(work => (
                <tr key={work.id}>
                  <td className={styles.workName}>{work.name}</td>
                  <td className={styles.workCost}>{work.cost} млн</td>
                  {MOBILIZATION_WORKS.map((mob) => {
                    const { cls } = getColGroup(mob.id);
                    const cellKey = `${work.id}-${mob.id}`;
                    const active = isColActiveThisYear(mob.id, globalYear);
                    const isSelCol = multiMode && selectedCol === mob.id;
                    const rate = work.successRates[mob.id] || 0;

                    const boughtByMe = multiMode
                      ? selectedLUs.length > 0 && selectedLUs.every(id => !!getProgress(id).purchasedCells?.[cellKey])
                      : !!(activeProg?.purchasedCells?.[cellKey]);

                    const someBought = multiMode
                      ? selectedLUs.some(id => !!getProgress(id).purchasedCells?.[cellKey])
                      : false;

                    const displayRate = multiMode
                      ? (() => {
                        const buyer = selectedLUs.find(id => !!getProgress(id).purchasedCells?.[cellKey]);
                        return buyer ? (getProgress(buyer).purchasedCells[cellKey]?.successRate ?? rate) : rate;
                      })()
                      : rate;

                    const blockedMe = activeLU && !multiMode && !boughtByMe
                      ? (getProgress(activeLU.cellRef).blockedColumns || []).includes(mob.id)
                      : false;
                    const companyDoneMe = blockedMe && getProgress(activeLU.cellRef).companyCompletedWorks?.includes(mob.id);
                    const repeatMe = activeLU && !multiMode && !blockedMe && !boughtByMe
                      ? Object.values(getProgress(activeLU.cellRef).columnsByYear || {}).includes(mob.id)
                      : false;

                    const validLUsForSel = isSelCol ? selectedLUs.filter(id => colStatus(mob.id, id).ok) : [];
                    const allBought = isSelCol && validLUsForSel.length > 0 && validLUsForSel.every(id => !!getProgress(id).purchasedCells?.[cellKey]);
                    const canClickMulti = isSelCol && active && validLUsForSel.length > 0 && !allBought;
                    const canClickSingle = !multiMode && activeLU && !boughtByMe && active && !blockedMe && colStatus(mob.id, activeLU.cellRef).ok;
                    const clickable = canClickMulti || canClickSingle;

                    const colNoneValid = multiMode && selectedLUs.length > 0
                      && selectedLUs.filter(id => colStatus(mob.id, id).ok).length === 0;

                    if (!active) {
                      return (
                        <td key={mob.id} className={`${styles.cell} ${styles[cls] || ''} ${styles.cellYearInactive}`}
                          style={{ cursor: 'not-allowed', opacity: 0.25, filter: 'grayscale(1)' }}
                          title={`Доступен в годы: ${mob.years?.join(', ') || '—'}`}
                        >
                          <div className={styles.cellUnavailable}>
                            <span className={styles.cellLockIcon}>—</span>
                          </div>
                        </td>
                      );
                    }

                    let cCls = `${styles.cell} ${styles[cls] || ''}`;
                    if (boughtByMe) cCls += ` ${styles.purchased}`;
                    else if (someBought) cCls += ` ${styles.purchased}`;
                    else if (blockedMe) cCls += ` ${styles.pastPurchased}`;
                    else if (repeatMe) cCls += ` ${styles.repeatable}`;
                    else if (colNoneValid) cCls += ` ${styles.unavailable}`;
                    else if (clickable) cCls += ` ${styles.available}`;
                    else cCls += ` ${styles.unavailable}`;

                    return (
                      <td key={mob.id} className={cCls}
                        onClick={() => clickable && openPurchaseModal(work, mob)}
                        style={{
                          cursor: clickable ? 'pointer' : 'not-allowed',
                          outline: isSelCol && !colNoneValid ? '2px solid rgba(255,152,0,.4)' : 'none',
                          outlineOffset: '-2px',
                          opacity: (blockedMe || colNoneValid) && !companyDoneMe ? 0.35 : 1,
                        }}
                        title={
                          boughtByMe ? `Куплено: +${displayRate}%`
                            : someBought ? `Частично куплено: +${displayRate}%`
                              : companyDoneMe ? 'Уже выполнено нефтяной компанией'
                                : blockedMe ? (getProgress(activeLU.cellRef).companyCompletedWorks && mob.id === 'srr_2d'
                                  ? 'Недоступно: СРР 3D уже выполнены компанией' : 'Заблокирован')
                                : colNoneValid ? 'Недоступен для выбранных участков'
                                  : repeatMe ? '↺ Доступен повторно'
                                    : canClickMulti ? `Купить для ${validLUsForSel.length} уч.`
                                      : canClickSingle ? 'Нажмите для покупки' : 'Недоступно'
                        }
                      >
                        {boughtByMe ? (
                          <div className={styles.cellPurchased}><span className={styles.cellRate}>{displayRate}%</span></div>
                        ) : someBought ? (
                          <div className={styles.cellPurchased} style={{ opacity: 0.6 }}><span className={styles.cellRate}>~{displayRate}%</span></div>
                        ) : blockedMe || colNoneValid ? (
                          <div className={styles.cellUnavailable}><span className={styles.cellLockIcon}>{companyDoneMe ? '✓' : '✕'}</span></div>
                        ) : repeatMe ? (
                          <div className={styles.cellAvailable}><span className={styles.cellHiddenRate}>↺</span><span className={styles.cellHoverInfo}>Повтор</span></div>
                        ) : (
                          <div className={styles.cellAvailable}>
                            <span className={styles.cellHiddenRate}>?</span>
                            <span className={styles.cellHoverInfo}>{canClickMulti && validLUsForSel.length > 1 ? `×${validLUsForSel.length}` : 'Купить'}</span>
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}

              <tr className={styles.totalsRow}>
                <td colSpan="2" className={styles.totalsLabel}><strong>Итоговая успешность:</strong></td>
                {MOBILIZATION_WORKS.map((mob) => {
                  const { cls } = getColGroup(mob.id);
                  const active = isColActiveThisYear(mob.id, globalYear);
                  const succ = colRateActive(mob.id);

                  const checkProgs = multiMode && selectedLUs.length > 0
                    ? selectedLUs.map(id => research.progressByLU[id] || defaultProgress())
                    : activeProg ? [activeProg] : [];

                  const bought = checkProgs.some(prog =>
                    Object.keys(prog.purchasedCells || {}).some(k => k.endsWith(`-${mob.id}`))
                  );

                  const blocked = !multiMode && activeLU
                    ? (getProgress(activeLU.cellRef).blockedColumns || []).includes(mob.id)
                    : false;
                  const repeat = !multiMode && activeLU && !blocked
                    ? Object.values(getProgress(activeLU.cellRef).columnsByYear || {}).includes(mob.id)
                    : false;

                  if (!active) {
                    return (
                      <td key={mob.id} className={`${styles.totalsCell} ${styles[cls] || ''}`}
                        style={{ opacity: 0.25, filter: 'grayscale(1)' }}>
                        <span style={{ color: '#bbb', fontSize: '0.9rem' }}>—</span>
                      </td>
                    );
                  }

                  return (
                    <td key={mob.id} className={`${styles.totalsCell} ${styles[cls] || ''}`}>
                      {bought
                        ? <span className={`${styles.totalSuccess} ${succ >= 60 ? styles.high : succ >= 40 ? styles.medium : styles.low}`}>{succ}%</span>
                        : blocked ? <span style={{ color: '#bdbdbd', fontSize: '0.9rem' }}>✕</span>
                          : repeat ? <span style={{ color: '#ff9800', fontSize: '0.9rem' }}>↺</span>
                            : <span className={styles.lockedTotal}>?</span>}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {showYearConfirm && (
        <div className={styles.cellModalOverlay} onClick={() => setShowYearConfirm(false)}>
          <div className={styles.cellModal} onClick={e => e.stopPropagation()}>
            <button className={styles.closeModal} onClick={() => setShowYearConfirm(false)}>✕</button>
            <h3 style={{ color: '#ff9800' }}>Завершить год {globalYear}?</h3>
            <div className={styles.modalInfo}>
              <p style={{ textAlign: 'center', color: '#d32f2f', fontWeight: 600 }}>Оставшееся время будет потеряно!</p>
              <p style={{ textAlign: 'center', color: '#666' }}>Осталось: {fmt(timeRemaining)}</p>
              {REFUSAL_YEARS.includes(globalYear) && <p style={{ textAlign: 'center', color: '#e65100', fontWeight: 'bold', marginTop: 8 }}>Этот год — год возможного отказа от участков</p>}
            </div>
            <div className={styles.modalActions}>
              <button className={styles.purchaseModalBtn} onClick={doFinishYear} style={{ background: '#ff9800' }}>Да, завершить</button>
              <button className={styles.cancelModalBtn} onClick={() => setShowYearConfirm(false)}>Отмена</button>
            </div>
          </div>
        </div>
      )}

      {purchaseModal && (
        <div className={styles.cellModalOverlay} onClick={() => setPurchaseModal(null)}>
          <div className={styles.cellModal} onClick={e => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <button className={styles.closeModal} onClick={() => setPurchaseModal(null)}>✕</button>
            <p style={{ margin: '0 0 2px', fontSize: '0.75rem', color: '#999', fontWeight: 400 }}>
              {purchaseModal.multi
                ? `${purchaseModal.toBuy.length} участка · ${purchaseModal.toBuy.map(id => ownedLUs.find(l => l.cellRef === id)?.name || displayCellRef(id)).join(', ')}`
                : ownedLUs.find(l => l.cellRef === purchaseModal.luId)?.name || displayCellRef(purchaseModal.luId)}
            </p>
            <p style={{ margin: '0 0 1.25rem', fontWeight: 700, fontSize: '0.95rem', lineHeight: 1.4, paddingRight: '2rem', color: '#333' }}>{purchaseModal.work.name}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: '1rem' }}>
              {purchaseModal.multi ? (
                purchaseModal.breakdown.some(b => b.needsMob) && (
                  <div style={{ background: '#f8f9fa', borderRadius: 8, padding: '10px 14px' }}>
                    <div style={{ fontSize: '0.7rem', color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6, fontWeight: 600 }}>Мобилизация</div>
                    {purchaseModal.breakdown.map(({ luId, needsMob }) => {
                      const luName = ownedLUs.find(l => l.cellRef === luId)?.name || displayCellRef(luId);
                      return needsMob
                        ? <div key={luId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', padding: '2px 0' }}><span style={{ color: '#555' }}>{luName}</span><span style={{ color: '#333', fontWeight: 600 }}>{purchaseModal.mob.cost} млн</span></div>
                        : <div key={luId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', padding: '2px 0' }}><span style={{ color: '#aaa' }}>{luName}</span><span style={{ color: '#aaa', fontSize: '0.8rem' }}>оплачена ✓</span></div>;
                    })}
                  </div>
                )
              ) : (
                <div style={{ background: '#f8f9fa', borderRadius: 8, padding: '10px 14px' }}>
                  <div style={{ fontSize: '0.7rem', color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6, fontWeight: 600 }}>Мобилизация</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
                    <span style={{ color: '#555' }}>{purchaseModal.mob.name}</span>
                    {purchaseModal.needsMob ? <span style={{ color: '#333', fontWeight: 600 }}>{purchaseModal.mob.cost} млн</span> : <span style={{ color: '#aaa', fontSize: '0.8rem' }}>оплачена ✓</span>}
                  </div>
                </div>
              )}
              <div style={{ background: '#f8f9fa', borderRadius: 8, padding: '10px 14px' }}>
                <div style={{ fontSize: '0.7rem', color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6, fontWeight: 600 }}>НИР</div>
                {purchaseModal.multi
                  ? purchaseModal.breakdown.map(({ luId }) => { const n = ownedLUs.find(l => l.cellRef === luId)?.name || displayCellRef(luId); return <div key={luId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', padding: '2px 0' }}><span style={{ color: '#555' }}>{n}</span><span style={{ color: '#333', fontWeight: 600 }}>{purchaseModal.work.cost} млн</span></div>; })
                  : <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}><span style={{ color: '#555' }}>{purchaseModal.work.name}</span><span style={{ color: '#333', fontWeight: 600 }}>{purchaseModal.work.cost} млн</span></div>}
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: player.budget < purchaseModal.total ? '#ffebee' : '#e8f5e9', borderRadius: 8, padding: '10px 14px', marginBottom: '1.25rem' }}>
              <span style={{ fontWeight: 600, color: player.budget < purchaseModal.total ? '#c62828' : '#2e7d32', fontSize: '0.9rem' }}>
                {player.budget < purchaseModal.total ? '⚠ Недостаточно средств' : 'Итого'}
              </span>
              <span style={{ fontWeight: 700, fontSize: '1.1rem', color: player.budget < purchaseModal.total ? '#c62828' : '#2e7d32' }}>{purchaseModal.total} млн руб.</span>
            </div>
            <div className={styles.modalActions}>
              <button className={styles.purchaseModalBtn} onClick={confirmPurchase} disabled={purchasePending || player.budget < purchaseModal.total}>{purchasePending ? 'Подтверждаем...' : 'Купить'}</button>
              <button className={styles.cancelModalBtn} onClick={() => setPurchaseModal(null)} disabled={purchasePending}>Отмена</button>
            </div>
            {purchaseError && <p role="alert" style={{ margin: '12px 0 0', color: '#c62828' }}>{purchaseError}</p>}
          </div>
        </div>
      )}

      {showYearResultsModal && (() => {
        const timerColors = getResultsTimerColor();
        return (
          <div className={styles.cellModalOverlay}>
            <div className={styles.cellModal} onClick={e => e.stopPropagation()} style={{ maxWidth: 500 }}>
              <h3 style={{ textAlign: 'center', color: '#1565c0', marginBottom: 12 }}>Итоги {globalYear} года</h3>
              <div style={{ textAlign: 'center', padding: '10px 16px', background: timerColors.bg, borderRadius: 8, border: `2px solid ${timerColors.border}`, marginBottom: 16 }}>
                <div style={{ fontSize: '1.8rem', fontWeight: 800, color: timerColors.text, fontVariantNumeric: 'tabular-nums', letterSpacing: '0.05em' }}>{fmt(resultsTimeRemaining)}</div>
                <div style={{ fontSize: '0.82rem', color: '#666', marginTop: 2 }}>{player.sessionId ? 'До окончания общего таймера' : globalYear >= 10 ? 'Автопереход к завершению' : `Автопереход на год ${globalYear + 1}`}</div>
              </div>
              <div className={styles.modalInfo}>
                <p style={{ textAlign: 'center', marginBottom: 10, color: '#444', fontSize: '0.9rem' }}>Результаты в <strong>{globalYear} году</strong></p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {Object.values(gridCells.owned).map(cell => {
                    const prog = research.progressByLU[cell.cellRef] || defaultProgress();
                    const worksThisYear = (prog.purchasedWorksByYear?.[globalYear] || []).length;
                    const col = prog.columnsByYear?.[globalYear];
                    const colName = col ? MOBILIZATION_WORKS.find(m => m.id === col)?.name : null;
                    const skipped = (prog.skippedYears || []).includes(globalYear);
                    const spent = (prog.purchasedWorksByYear?.[globalYear] || []).reduce((s, w) => s + (w.baseCost || 0), 0);
                    return (
                      <div key={cell.cellRef} style={{ padding: '8px 12px', background: '#f8f9fa', borderRadius: 8, border: '1px solid #e0e0e0' }}>
                        <div style={{ fontWeight: 700, marginBottom: 3, color: '#222' }}>{cell.name?.replace(cell.cellRef, displayCellRef(cell.cellRef)) || `Участок ${displayCellRef(cell.cellRef)}`}</div>
                        {skipped ? <div style={{ color: '#ff9800', fontSize: '0.85rem' }}>Исследования пропущены</div>
                          : colName ? <><div style={{ fontSize: '0.85rem', color: '#555' }}>Направление: <strong>{colName}</strong></div><div style={{ fontSize: '0.85rem', color: '#555' }}>НИР: <strong>{worksThisYear}</strong> шт. · Потрачено: <strong>{spent} млн</strong></div></>
                            : <div style={{ fontSize: '0.85rem', color: '#999' }}>Направление не выбрано</div>}
                      </div>
                    );
                  })}
                </div>
              </div>
              {yearReadyError && <p role="alert" style={{ color: '#c62828', textAlign: 'center' }}>{yearReadyError}</p>}
              <div className={styles.modalActions} style={{ marginTop: 16 }}>
                <button className={styles.purchaseModalBtn} onClick={confirmNextYear}>{player.sessionId ? 'Готово' : globalYear >= 10 ? 'Завершить игру' : `Перейти на год ${globalYear + 1}`}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {(waiting || savedWaiting) && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: '2.5rem', maxWidth: 480, width: '90%', boxShadow: '0 10px 50px rgba(0,0,0,0.4)', textAlign: 'center' }}>
            <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⏳</div>
            <h3 style={{ color: '#2e7d32', marginBottom: '0.5rem', fontSize: '1.4rem' }}>Готовность команд</h3>
            <p style={{ color: '#666', marginBottom: '1.5rem' }}>Переход произойдёт по общему таймеру или по команде администратора</p>
            <div style={{ background: '#f0f0f0', borderRadius: 8, height: 12, marginBottom: '1rem', overflow: 'hidden' }}>
              <div style={{ width: `${(waitingReadyCount / Math.max(waitingTotalCount, 1)) * 100}%`, height: '100%', background: '#2fa394', borderRadius: 8, transition: 'width 0.4s ease' }} />
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#333', marginBottom: '1rem' }}>{waitingReadyCount} / {waitingTotalCount} команд готовы</div>
            {waitingReadyTeams.length > 0 && (
              <div style={{ textAlign: 'left', background: '#f8f9fa', borderRadius: 8, padding: '0.75rem 1rem' }}>
                {waitingReadyTeams.map((id, i) => <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: '0.9rem', color: '#444' }}><span style={{ color: '#2fa394', fontWeight: 700 }}>✓</span> {id}</div>)}
              </div>
            )}
            <p style={{ marginTop: '1rem', fontSize: '0.8rem', color: '#aaa' }}><WaitingTimer /></p>
          </div>
        </div>
      )}

      {showPipelineModal && (
        <PipelineCompletionModal ownedCells={gridCells.owned} allTeamsCells={gridCells.allTeams}
          onContinue={confirmNextYear} />
      )}

      {showRefusalIntro && (
        <div className={styles.cellModalOverlay}>
          <div className={styles.cellModal} role="dialog" aria-modal="true" aria-label="Нефтепровод и участки">
            <h3>{globalYear === 3 ? 'Проектирование нефтепровода' : 'Строительство нефтепровода'}</h3>
            <div className={styles.modalInfo}>
              {globalYear === 3 ? (
                <p>Нефтепровод начали проектировать. Согласно предварительной документации, он пройдет с запада на восток. Учитывайте также информацию, полученную о нефтепроводе ранее.</p>
              ) : (
                <p>Нефтепровод уже строится. Точка сдачи нефти в него будет вблизи центральной части участков крупной компании-недропользователя. Учитывайте также информацию, полученную о нефтепроводе ранее.</p>
              )}
            </div>
            {player.sessionId && <p><WaitingTimer /></p>}
            {refusalError && <p role="alert" style={{ color: '#c62828', textAlign: 'center' }}>{refusalError}</p>}
            <div className={styles.modalActions}>
              <button className={styles.purchaseModalBtn} onClick={() => {
                startRefusalTimer();
              }} disabled={refusalSaving}>{refusalSaving ? 'Подключаем таймер…' : 'Выбрать участки'}</button>
            </div>
          </div>
        </div>
      )}

      {showRefusalModal && (
        <div className={styles.cellModalOverlay}>
          <div className={`${styles.cellModal} ${styles.mapModal}`} onClick={e => e.stopPropagation()} style={{ maxWidth: 700, width: '95%' }}>
            <h3 style={{ textAlign: 'center', color: '#e65100' }}>Отказ от лицензионных участков</h3>
            <div className={styles.modalInfo}>
              <div style={{ textAlign: 'center', padding: '4px 12px', background: '#fff3e0', borderRadius: 8, border: '2px solid #ff9800', margin: 0 }}>
                <span style={{ fontWeight: 700, fontSize: '1.1rem', color: '#e65100' }}>Время: {fmt(displayedRefusalLeft)}</span>
              </div>
              {displayedRefusalLeft <= 0 && <p style={{ textAlign: 'center', margin: 0 }}>Время истекло. Участки для отказа выбираются автоматически.</p>}
              {refusalSaving && <p style={{ textAlign: 'center', margin: 0 }}>Сохраняем отказ от участков…</p>}
              {refusalError && <p role="alert" style={{ textAlign: 'center', color: '#c62828', margin: 0 }}>{refusalError}</p>}
              {globalYear === 5 ? (
                <p style={{ textAlign: 'center', lineHeight: 1.4, margin: 0 }}>
                  После 5-го года ваша команда продолжает разработку только на <strong>одном участке</strong>.
                  У вас <strong>{ownedLUs.length}</strong> {ownedLUs.length === 1 ? 'участок' : 'участка(-ов)'} — необходимо отказаться
                  от <strong>{requiredRefusalCount}</strong> {requiredRefusalCount === 1 ? 'участка' : 'участков'}.
                  Выберите {requiredRefusalCount === 1 ? 'его' : 'их'} на карте.
                </p>
              ) : (
                <p style={{ textAlign: 'center', lineHeight: 1.4, margin: 0 }}>
                  У вас <strong>{ownedLUs.length} участка(-ов)</strong>. Необходимо отказаться
                  от <strong>{requiredRefusalCount}</strong> {requiredRefusalCount === 1 ? 'участка' : 'участков'}.
                  Выберите {requiredRefusalCount === 1 ? 'его' : 'их'} на карте.
                </p>
              )}
              {ownedLUs.length > 0
                ? <RefusalMap ownedCells={gridCells.owned} allTeamsCells={gridCells.allTeams} selectedRefs={refusalRefs} maxCount={requiredRefusalCount} onToggle={toggleRefusalRef} sceneImages={sceneImages} />
                : <p style={{ textAlign: 'center', color: '#999' }}>Нет участков для отказа</p>}
            </div>
            <div className={styles.modalActions}>
              <button
                className={styles.purchaseModalBtn}
                onClick={() => handleRefusalAccept(refusalRefs)}
                disabled={refusalSaving || displayedRefusalLeft <= 0 || refusalRefs.length !== requiredRefusalCount}
                style={{ background: !refusalSaving && displayedRefusalLeft > 0 && refusalRefs.length === requiredRefusalCount ? '#e65100' : '#bbb', cursor: !refusalSaving && displayedRefusalLeft > 0 && refusalRefs.length === requiredRefusalCount ? 'pointer' : 'not-allowed' }}
              >
                {refusalRefs.length === requiredRefusalCount
                  ? `Отказаться от: ${refusalRefs.map(displayCellRef).join(', ')}`
                  : `Выберите ещё ${requiredRefusalCount - refusalRefs.length} участок(-ов)`}
              </button>
            </div>
          </div>
          <RefusalTour onDone={() => { }} refusalCount={requiredRefusalCount} />
        </div>
      )}

      {postRefusalGeologyRef !== null && (
        <div className={styles.cellModalOverlay}>
          <div className={styles.cellModal} role="dialog" aria-modal="true" aria-label="Геология оставшегося участка">
            <h3>Геология оставшегося месторождения</h3>
            <div className={styles.modalInfo}>
              {postRefusalGeologyRef
                ? <GeologyInfoCard cellRef={postRefusalGeologyRef} />
                : <p>У команды не осталось участка. Геологические данные отсутствуют.</p>}
            </div>
            <div className={styles.modalActions}>
              <button className={styles.purchaseModalBtn} onClick={() => {
                setPostRefusalGeologyRef(null);
                goToNextYear();
                setShowYearResultsModal(true);
              }}>Продолжить</button>
            </div>
          </div>
        </div>
      )}

      {showPostRefusalModal && (
        <div className={styles.cellModalOverlay}>
          <div className={styles.cellModal} onClick={e => e.stopPropagation()} style={{ maxWidth: 580, width: '95%' }}>
            <h3 style={{ textAlign: 'center', color: '#1565c0' }}>Предложение от материнской компании</h3>
            <div className={styles.modalInfo}>
              <p style={{ textAlign: 'center', lineHeight: 1.7, fontSize: '1.05rem', margin: '0 0 12px 0' }}>
                Материнская компания предлагает бесплатно взять 1 участок в обмен на 1 ваш участок. Вы можете согласиться или отказаться и продолжить с текущими участками.
              </p>
            </div>
            {exchangeError && <p role="alert" style={{ color: '#c62828', textAlign: 'center' }}>{exchangeError}</p>}
            <div className={styles.modalActions}>
              <button
                className={styles.purchaseModalBtn}
                style={{ background: '#1565c0' }}
                disabled={exchangeSaving}
                onClick={() => {
                  setShowPostRefusalModal(false);
                  setExchangeMyRef(null);
                  setExchangeCompanyRef(null);
                  setShowCompanyExchangeModal(true);
                }}
              >
                Согласиться на обмен
              </button>
              <button
                className={styles.cancelModalBtn}
                disabled={exchangeSaving}
                onClick={handleExchangeDecline}
              >
                {exchangeSaving ? 'Сохраняем решение…' : 'Отказаться, продолжить'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCompanyExchangeModal && (
        <div className={styles.cellModalOverlay}>
          <div className={`${styles.cellModal} ${styles.mapModal}`} onClick={e => e.stopPropagation()} style={{ maxWidth: 820, width: '97%' }}>
            <h3 style={{ textAlign: 'center', color: '#1565c0' }}>Обмен участками с материнской компанией</h3>
            <div className={styles.modalInfo}>
              <p style={{ textAlign: 'center', color: '#555', margin: 0, fontSize: '0.95rem' }}>
                Нажмите на <strong style={{ color: '#0d47a1' }}>свой участок</strong> (синий) чтобы отдать,
                затем на <strong style={{ color: '#bf360c' }}>участок материнской компании</strong> (оранжевый) чтобы получить.
              </p>
              <RefusalMap
                mode="exchange"
                ownedCells={gridCells.owned}
                allTeamsCells={gridCells.allTeams}
                companyCells={BLOCKED_CELLS.company}
                selectedMyRef={exchangeMyRef}
                selectedCompanyRef={exchangeCompanyRef}
                onSelectMy={exchangeSaving ? undefined : setExchangeMyRef}
                onSelectCompany={exchangeSaving ? undefined : setExchangeCompanyRef}
                sceneImages={sceneImages}
              />
            </div>

            {exchangeError && <p role="alert" style={{ color: '#c62828', textAlign: 'center' }}>{exchangeError}</p>}
            <div className={styles.modalActions}>
              <button
                className={styles.purchaseModalBtn}
                disabled={exchangeSaving || !exchangeMyRef || !exchangeCompanyRef}
                style={{
                  background: exchangeMyRef && exchangeCompanyRef ? '#1565c0' : '#bbb',
                  cursor: exchangeMyRef && exchangeCompanyRef ? 'pointer' : 'not-allowed',
                }}
                onClick={handleCompanyExchange}
              >
                {exchangeSaving ? 'Сохраняем обмен…' : exchangeMyRef && exchangeCompanyRef
                  ? `Обменять ${displayCellRef(exchangeMyRef)} → ${displayCellRef(exchangeCompanyRef)}`
                  : 'Выберите оба участка'}
              </button>
              <button
                className={styles.cancelModalBtn}
                disabled={exchangeSaving}
                onClick={handleExchangeDecline}
              >
                Отказаться от обмена
              </button>
            </div>
          </div>
        </div>
      )}

      {showFinalModal && (
        <div className={styles.cellModalOverlay}>
          <div className={styles.cellModal}>
            <h3 style={{ textAlign: 'center', color: '#2e7d32', fontSize: '1.5rem' }}>Исследования завершены!</h3>
            <div className={styles.modalInfo}>
              <p style={{ textAlign: 'center', fontSize: '1.1rem', marginBottom: 12 }}>Все 10 лет пройдены</p>
              {Object.keys(gridCells.owned).map(cellRef => (
                <div key={cellRef} style={{ padding: '6px 14px', background: '#e8f5e9', borderRadius: 6, marginBottom: 4, fontWeight: 600 }}>✓ Участок {displayCellRef(cellRef)}</div>
              ))}
            </div>
            <div className={styles.modalActions}>
              <button className={styles.purchaseModalBtn} onClick={onComplete}>Перейти к зоне событий</button>
            </div>
          </div>
        </div>
      )}

      <ResearchPanelTour globalYear={globalYear} onDone={() => {}} />
    </div>
  );
}
