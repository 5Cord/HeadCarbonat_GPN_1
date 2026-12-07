// Frontend часть
/**
 * useSocket.js
 *
 * - При монтировании ВСЕГДА пытается подключиться если есть token+sessionId
 *   (включая случай обновления страницы — persist восстановит token из localStorage)
 * - timer:tick с сервера = единственный источник времени в онлайне
 * - При дисконнекте — connectedRef сбрасывается, при реконнекте — восстанавливается
 * - ФИКС: при реконнекте явно запрашиваем full_state у сервера
 */

import { useEffect, useRef } from 'react';
import useGameStore from '../store/gameStore';
import { connectSocket, disconnectSocket, getSocket } from './apiHelpers';
import { normalizeResearchConfig, restoreConfirmedResearchYears, restoreSuccessfulResearchColumns } from './Research/researchData';
import { resolveLicenseUnits } from './RegionMap/luCards';
import { restoreSavedTeamState, restoreLiveTeamState, restoreFieldWorkRows, restoreStageProgress, reconcileResearchPurchases } from './teamSnapshotRestore';
import { applyCompanyPlotProgress, normalizeCompanyPlotScenarios } from './Research/companyPlotProgress';
import { applyTeamChanges, diffTeamState } from './teamStatePatch';
import { hasStaleActiveEventYear } from './Events/eventYearState';
import { syncTimerClock, clearTimerClock } from './timerClock';

// Пустой прогресс ЛУ для восстановления из БД.
const emptyLUProgress = () => ({
  purchasedWorks: [], purchasedWorksByYear: {},
  purchasedCells: {}, purchasedCellsByYear: {},
  mobilizedColumns: [], mobilizedColumnsByYear: {}, columnsByYear: {},
  totalSpent: 0, spentByYear: {},
  successRates: {}, successRatesByYear: {},
  skippedYears: [], completedColumns: [],
  completedYears: [],
});

const teamSnapshot = st => ({
  year: st.globalTimer.currentYear,
  game: { status: st.game.status, currentScreen: st.game.currentScreen, currentLUProgress: st.game.currentLUProgress },
  licenseUnits: st.licenseUnits,
  research: st.research,
  events: st.events,
  fieldWork: st.fieldWork,
  results: st.results,
  statistics: st.statistics,
  cellScenarios: st.cellScenarios,
  cellScenariosProcessedYear: st.cellScenariosProcessedYear,
  completedAuctions: st.auctions.completed,
});

export default function useSocket() {
  const player       = useGameStore(s => s.player);
  const { token, sessionId, teamId } = player;
  const connectedRef = useRef(false);

  useEffect(() => {
    if (!token || !sessionId || !teamId) return;

    // Не создаём второе соединение если уже есть живое
    if (connectedRef.current) return;
    connectedRef.current = true;
    let snapshotReady = false;
    let snapshotRevision = 0;
    const pendingKey = `team-state-pending:${sessionId}:${teamId}`;
    let pendingChanges = [];
    try {
      const stored = JSON.parse(localStorage.getItem(pendingKey) || '[]');
      if (Array.isArray(stored)) pendingChanges = stored;
    } catch { /* An invalid local queue cannot be replayed. */ }
    let snapshotSaving = false;
    let knownLuCardIds = null;
    let earlyTeamState = null;
    let retrySnapshotTimer = null;
    let retryReadyTimer = null;
    let disconnectNoticeTimer = null;
    let syncFallbackTimer = null;
    let hasSynchronized = false;
    let applyingFullState = false;
    let disposed = false;
    const RECONNECT_NOTICE_DELAY_MS = 8000;

    const clearConnectionTimers = () => {
      if (disconnectNoticeTimer) clearTimeout(disconnectNoticeTimer);
      if (syncFallbackTimer) clearTimeout(syncFallbackTimer);
      disconnectNoticeTimer = null;
      syncFallbackTimer = null;
    };

    useGameStore.setState({ connectionStatus: 'syncing' });

    const persistPending = () => {
      if (pendingChanges.length) localStorage.setItem(pendingKey, JSON.stringify(pendingChanges));
      else localStorage.removeItem(pendingKey);
    };
    const scheduleRetry = () => {
      if (disposed || retrySnapshotTimer) return;
      retrySnapshotTimer = setTimeout(() => {
        retrySnapshotTimer = null;
        flushChanges();
      }, 2000);
    };
    const flushChanges = () => {
      if (!activeSocket.connected || !snapshotReady || snapshotSaving || !pendingChanges.length) return;
      const changes = pendingChanges.slice(0, 200);
      snapshotSaving = true;
      activeSocket.timeout(5000).emit('state:save', { changes }, (error, response) => {
        if (disposed) return;
        snapshotSaving = false;
        if (error || !response?.ok) {
          scheduleRetry();
          return;
        }
        pendingChanges.splice(0, changes.length);
        persistPending();
        flushChanges();
      });
    };
    const queueChanges = changes => {
      if (!changes.length) return;
      pendingChanges.push(...changes);
      persistPending();
      flushChanges();
    };

    const activeSocket = connectSocket(token, sessionId, {

      // ── Таймер ── ГЛАВНЫЙ источник времени в онлайне ──────────────────────
      onTimerTick: (data) => {
        syncTimerClock(data);
        useGameStore.setState(st => ({
          globalTimer: {
            ...st.globalTimer,
            currentYear:     data.currentYear,
            phase:           data.phase,
            timeRemaining:   data.timeRemaining,
            isRunning:       data.isRunning,
            isPaused:        data.isPaused,
            pendingRefusal:  data.pendingRefusal  ?? false,
            refusalTimeLeft: data.refusalTimeLeft ?? 0,
          },
          game: { ...st.game, currentYear: data.currentYear },
        }));
      },

      onTimerExpired: ({ year, phase }) => {
        console.log(`⏰ [FRONT] timer:expired year=${year} phase=${phase}`);
        // RESEARCH — ResearchPanel шлёт year:ready сам через свой модал
        // RESULTS   — бэк сам двигает год через _autoAdvancePhase
        // REGION_MAP — отдельная логика, не трогаем
        const EMIT_YEAR_READY_PHASES = [];
        if (EMIT_YEAR_READY_PHASES.includes(phase)) {
          console.log(`⏰ [FRONT] emitting year:ready for phase=${phase}`);
          const socket = getSocket();
          if (socket?.connected) {
            socket.emit('year:ready', { year });
          }
        } else {
          console.log(`⏰ [FRONT] NOT emitting year:ready for phase=${phase} (waiting for backend)`);
        }
      },

      onTimerState: (data) => {
        syncTimerClock(data);
        console.log(`🕐 [FRONT] timer:state year=${data.currentYear} phase=${data.phase} t=${data.timeRemaining}`);
        useGameStore.setState(st => ({
          globalTimer: {
            ...st.globalTimer,
            currentYear:     data.currentYear     ?? st.globalTimer.currentYear,
            phase:           data.phase           ?? st.globalTimer.phase,
            timeRemaining:   data.timeRemaining   ?? st.globalTimer.timeRemaining,
            isRunning:       data.isRunning       ?? st.globalTimer.isRunning,
            isPaused:        data.isPaused        ?? st.globalTimer.isPaused,
            pendingRefusal:  data.pendingRefusal  ?? st.globalTimer.pendingRefusal,
            refusalTimeLeft: data.refusalTimeLeft ?? st.globalTimer.refusalTimeLeft,
          },
          game: { ...st.game, currentYear: data.currentYear ?? st.game.currentYear },
        }));
      },

      onYearAdvanced: ({ year }) => {
        console.log(`📅 [FRONT] year:advanced received year=${year}`);
        const { resetEventCardsForNewYear, applyYearTransitionForAllLUs } = useGameStore.getState();
        resetEventCardsForNewYear(year);
        applyYearTransitionForAllLUs(year - 1);
        // После года отказа (3→4, 5→6) идём на карту региона, иначе — на НИРы
        const fromRefusalYear = year === 4 || year === 6;
        useGameStore.setState({
          navigateToResearch: !fromRefusalYear,
          showRegionMapBanner: fromRefusalYear,
          yearEndToast: true,
        });
      },

      onYearReadyStatus: ({ year, readyCount, totalCount, readyTeams, teams }) => {
        const state = useGameStore.getState();
        if (Number(year) !== Number(state.game.currentYear)) return;
        if (state.game.currentScreen !== 'results' && state.results.yearEnd?.step !== 'waiting') return;
        state.setResultsYearEnd({
          readyCount,
          totalCount,
          readyTeamIds: readyTeams || [],
          teams: teams || [],
          ...(readyTeams?.includes(state.player.teamId) ? { step: 'waiting' } : {}),
        });
      },

      onRefusalRequired: () => {
        useGameStore.setState({ navigateToRefusal: true });
      },
      onCompanyExchangeRequired: () => {
        useGameStore.setState({ companyExchangeRecovery: 'pending' });
      },

      // ── Карта ────────────────────────────────────────────────────────────
      onCellsUpdated: (cells) => {
        const myId = useGameStore.getState().player.teamId;
        const owned = {};
        Object.entries(cells || {}).forEach(([ref, cell]) => {
          if (cell.ownedByTeamId === myId) {
            owned[ref] = { ...cell, cellRef: ref, id: ref, name: `Участок ${ref}` };
          }
        });
        useGameStore.setState(st => ({
          gridCells: { owned, allTeams: cells },
          research: applyCompanyPlotProgress(st.research, owned),
          cellScenarios: normalizeCompanyPlotScenarios(st.cellScenarios, owned),
          otherTeamsScene: _mergeSceneFromCells(cells, myId, st.otherTeamsScene),
        }));
      },

      // ── Аукционы ─────────────────────────────────────────────────────────
      onAuctionCreated: (auction) => {
        if (!auction) return;
        useGameStore.setState(st => ({
          auctions: {
            ...st.auctions,
            active: { ...st.auctions.active, [auction.cell_ref]: _fmt(auction) },
          },
        }));
      },

      onAuctionUpdated: (auction) => {
        if (!auction) return;
        useGameStore.setState(st => ({
          auctions: {
            ...st.auctions,
            active: { ...st.auctions.active, [auction.cell_ref]: _fmt(auction) },
          },
        }));
      },

      onAuctionBid: ({ cellRef, auction }) => {
        if (!auction) return;
        useGameStore.setState(st => ({
          auctions: {
            ...st.auctions,
            active: { ...st.auctions.active, [cellRef]: _fmt(auction) },
          },
        }));
      },

      onAuctionFinalized: ({ cellRef, winnerId, winnerName, finalBid }) => {
        const myId = useGameStore.getState().player.teamId;
        useGameStore.setState(st => {
          const active    = { ...st.auctions.active };
          const completed = { ...st.auctions.completed, [cellRef]: active[cellRef] };
          delete active[cellRef];
          let owned    = { ...st.gridCells.owned };
          let allTeams = { ...st.gridCells.allTeams };
          if (winnerId === myId) {
            const cellData = {
              id: cellRef, cellRef, name: `Участок ${cellRef}`,
              ownedByTeamId: myId, ownedByTeamName: winnerName,
              auctionPrice: finalBid, purchasedAt: new Date().toISOString(),
            };
            owned[cellRef]    = cellData;
            allTeams[cellRef] = cellData;
          } else {
            delete owned[cellRef];
          }
          return { auctions: { active, completed }, gridCells: { owned, allTeams } };
        });
      },

      onAuctionCancelled: ({ cellRef }) => {
        useGameStore.setState(st => {
          const active = { ...st.auctions.active };
          delete active[cellRef];
          return { auctions: { ...st.auctions, active } };
        });
      },

      // ── Полный стейт при коннекте / реконнекте ───────────────────────────
      onCellsScenariosUpdated: ({ scenarios }) => {
        useGameStore.setState(st => ({
          cellScenarios: normalizeCompanyPlotScenarios(scenarios ?? {}, st.gridCells.owned),
        }));
      },

      onTeamState: ({ state, revision }) => {
        if (!state || Number(revision) <= snapshotRevision) return;
        if (!hasSynchronized) {
          if (!earlyTeamState || Number(revision) > Number(earlyTeamState.revision)) {
            earlyTeamState = { state, revision };
          }
          return;
        }
        snapshotRevision = Number(revision);
        applyingFullState = true;
        const merged = applyTeamChanges(state, pendingChanges);
        useGameStore.setState(current => {
          const restored = restoreLiveTeamState(current, merged, current.globalTimer.currentYear);
          if (!restored) return current;
          restored.research = applyCompanyPlotProgress(restored.research, current.gridCells.owned);
          restored.cellScenarios = normalizeCompanyPlotScenarios(restored.cellScenarios, current.gridCells.owned);
          if (knownLuCardIds?.length) {
            restored.licenseUnits = { ...restored.licenseUnits,
              owned: resolveLicenseUnits(current.player.sessionConfig?.luCards)
                .filter(card => knownLuCardIds.includes(card.id)) };
          }
          return restored;
        });
        applyingFullState = false;
      },

      onTeamRefresh: () => {
        if (activeSocket.connected) activeSocket.emit('request_full_state');
      },

      onTeamLuPurchase: ({ luId }) => {
        if (!luId) return;
        knownLuCardIds = [...new Set([...(knownLuCardIds || []), luId])];
        useGameStore.setState(st => ({ licenseUnits: { ...st.licenseUnits,
          owned: resolveLicenseUnits(st.player.sessionConfig?.luCards)
            .filter(card => knownLuCardIds.includes(card.id)) } }));
      },

      onFullState: ({ timer, cells, auctions, budget, researchRows, eventsRows, eventAnswerRows, fieldWorkRows, resultRows, purchaseRows, luCardIds, scenarios, refusalDecision, fifthYearRefusal, refusalWindow, savedState, snapshotRevision: serverRevision }) => {
        if (!activeSocket.connected || useGameStore.getState().connectionStatus === 'kicked') return;
        // A stale team snapshot must not hide newer server ownership or refusal decisions.
        if (hasSynchronized && Number(serverRevision) < snapshotRevision) savedState = null;
        const recoveringConnection = !hasSynchronized || useGameStore.getState().connectionStatus !== 'connected';
        if (timer) syncTimerClock(timer);
        let recoveryBaseline = savedState || teamSnapshot(useGameStore.getState());
        if (Array.isArray(luCardIds)) knownLuCardIds = [...new Set([...(knownLuCardIds || []), ...luCardIds])];
        applyingFullState = true;
        snapshotReady = false;
        if (savedState) {
          useGameStore.setState(st => {
            const currentYear = timer?.currentYear ?? st.globalTimer.currentYear;
            if (hasSynchronized && savedState.year != null
                && Number(savedState.year) < Number(currentYear)) return st;
            if (hasSynchronized && Number(st.game.currentYear) === Number(currentYear)) {
              return restoreLiveTeamState(st, savedState, currentYear) || st;
            }
            return restoreSavedTeamState(st, savedState, currentYear);
          });
        }
        if (timer?.currentYear != null
            && hasStaleActiveEventYear(useGameStore.getState().events, timer.currentYear)) {
          useGameStore.getState().resetEventCardsForNewYear(timer.currentYear);
        }
        if (scenarios) useGameStore.setState({ cellScenarios: scenarios });
        useGameStore.setState(st => {
          const newTimer = timer ? {
            ...st.globalTimer,
            currentYear:     timer.currentYear,
            phase:           timer.phase,
            timeRemaining:   timer.timeRemaining,
            isRunning:       timer.isRunning,
            isPaused:        timer.isPaused,
            pendingRefusal:  timer.pendingRefusal  ?? false,
            refusalTimeLeft: timer.refusalTimeLeft ?? 0,
          } : st.globalTimer;

          const allTeams = cells || {};
          const myId     = st.player.teamId;
          const owned    = {};
          Object.entries(allTeams).forEach(([ref, cell]) => {
            if (cell.ownedByTeamId === myId) {
              owned[ref] = { ...cell, cellRef: ref, id: ref, name: `Участок ${ref}` };
            }
          });
          const currentLU = owned[st.licenseUnits.current?.cellRef]
            || Object.values(owned)[0] || null;

          const activeAuctions = {};
          (auctions || []).forEach(a => {
            if (a) activeAuctions[a.cell_ref] = _fmt(a);
          });

          // Восстановление НИР из БД (только если localStorage пуст)
          let restoredResearch = st.research;
          if ((researchRows || []).length > 0 && !(purchaseRows || []).length
              && Object.keys(st.research.progressByLU || {}).length === 0) {
            const progressByLU = {};
            for (const row of researchRows) {
              const luId = row.lu_id;
              if (!progressByLU[luId]) {
                progressByLU[luId] = {
                  purchasedWorks: [], purchasedWorksByYear: {},
                  mobilizedColumns: [], mobilizedColumnsByYear: {}, columnsByYear: {},
                  totalSpent: 0, successRates: {}, successRatesByYear: {},
                  skippedYears: [], completedYears: [], completedColumns: [],
                  purchasedCells: {}, purchasedCellsByYear: {},
                };
              }
              const prog = progressByLU[luId];
              const yearWorks = Array.isArray(row.purchased_works_json) ? row.purchased_works_json : [];
              prog.purchasedWorksByYear[row.year] = yearWorks;
              prog.purchasedWorks = [...new Set([...prog.purchasedWorks, ...yearWorks])];
              prog.totalSpent += row.total_spent || 0;
              if (row.success_rates_json && typeof row.success_rates_json === 'object') {
                Object.assign(prog.successRates, row.success_rates_json);
              }
              if (row.column_id) {
                if (!prog.mobilizedColumns.includes(row.column_id)) prog.mobilizedColumns.push(row.column_id);
                prog.columnsByYear[row.year] = row.column_id;
              }
              if (row.skipped) prog.skippedYears.push(row.year);
              if (row.completed) prog.completedYears.push(row.year);
            }
            restoredResearch = { ...st.research, progressByLU };
          } else if ((purchaseRows || []).length > 0) {
            // Покупки НИР пишутся в research_purchases — собираем прогресс из них.
            // Ключ ячейки таблицы тот же, что при покупке: `${workId}-${mobId}`.
            const works  = normalizeResearchConfig(st.player.sessionConfig?.researchConfig);
            const byId   = Object.fromEntries(works.map(w => [w.id, w]));
            const progressByLU = { ...(st.research.progressByLU || {}) };
            const copied = new Set();

            for (const row of purchaseRows) {
              const luId = row.lu_id;
              if (!progressByLU[luId]) progressByLU[luId] = emptyLUProgress();
              else if (!copied.has(luId)) {
                const p = progressByLU[luId];
                progressByLU[luId] = {
                  ...p,
                  purchasedWorks: [...(p.purchasedWorks || [])],
                  purchasedWorksByYear: { ...(p.purchasedWorksByYear || {}) },
                  purchasedCells: { ...(p.purchasedCells || {}) },
                  purchasedCellsByYear: { ...(p.purchasedCellsByYear || {}) },
                  totalSpent: Number(p.totalSpent) || 0,
                  spentByYear: { ...(p.spentByYear || {}) },
                  successRates: { ...(p.successRates || {}) },
                  successRatesByYear: { ...(p.successRatesByYear || {}) },
                  mobilizedColumns: [...(p.mobilizedColumns || [])],
                  mobilizedColumnsByYear: { ...(p.mobilizedColumnsByYear || {}) },
                  columnsByYear: { ...(p.columnsByYear || {}) },
                  skippedYears: [...(p.skippedYears || [])],
                  completedYears: [...(p.completedYears || [])],
                };
              }
              copied.add(luId);
              const prog    = progressByLU[luId];
              const cellKey = `${row.work_id}-${row.mob_id}`;
              const rate    = byId[row.work_id]?.successRates?.[row.mob_id] ?? 0;
              const year    = row.year;
              const cost    = Number(row.cost) || 0;
              const alreadyRecorded = (prog.purchasedWorksByYear[year] || []).some(work =>
                (typeof work === 'string' ? work : work.id) === cellKey);

              const rw = {
                id: cellKey,
                name: `${row.work_name} | ${row.mob_name}`,
                baseCost: cost,
                successRates: { [row.mob_id]: rate },
                workType: row.work_id,
                mobilizationType: row.mob_id,
                metadata: { cellKey, workCost: byId[row.work_id]?.cost ?? 0, mobilizationCost: 0, successRate: rate, year },
              };
              const cell = { ...rw, successRate: rate };

              if (!alreadyRecorded) {
                prog.purchasedWorks.push(rw);
                prog.purchasedWorksByYear[year] = [...(prog.purchasedWorksByYear[year] || []), rw];
                prog.totalSpent += cost;
                prog.spentByYear[year] = (Number(prog.spentByYear[year]) || 0) + cost;
                const acc = Math.min((prog.successRates[row.mob_id] || 0) + rate, 95);
                prog.successRates[row.mob_id] = acc;
                prog.successRatesByYear[year] = { ...(prog.successRatesByYear[year] || {}), [row.mob_id]: acc };
              }
              prog.purchasedCells[cellKey] = cell;
              prog.purchasedCellsByYear[year] = { ...(prog.purchasedCellsByYear[year] || {}), [cellKey]: cell };

              if (!prog.mobilizedColumns.includes(row.mob_id)) prog.mobilizedColumns.push(row.mob_id);
              if (!(prog.mobilizedColumnsByYear[year] || []).includes(row.mob_id)) {
                prog.mobilizedColumnsByYear[year] = [...(prog.mobilizedColumnsByYear[year] || []), row.mob_id];
              }
              prog.columnsByYear[year] = row.mob_id;
            }
            restoredResearch = reconcileResearchPurchases(
              { ...st.research, progressByLU }, purchaseRows, newTimer.currentYear);
          }

          restoredResearch = restoreConfirmedResearchYears(restoredResearch, researchRows);
          restoredResearch = restoreSuccessfulResearchColumns(
            restoredResearch, purchaseRows, researchRows, eventsRows, newTimer.currentYear);
          restoredResearch = applyCompanyPlotProgress(restoredResearch, owned);

          // Подтверждённые сервером карточки и очки имеют приоритет над локальным снимком.
          let restoredEvents = st.events;
          if ((eventsRows || []).length > 0) {
            const lineScores = { ...st.events.lineScores };
            const historyByYear = { ...st.events.historyByYear };
            const linesByLU = { ...st.events.linesByLU };
            const skippedLines = { ...st.events.skippedLines };
            const revealedCards = { ...st.events.revealedCards };
            for (const row of eventsRows) {
              historyByYear[row.year] = { ...(historyByYear[row.year] || {}),
                lineScores: { ...(historyByYear[row.year]?.lineScores || {}) } };
              historyByYear[row.year].lineScores[row.lu_id] = row.score || 0;
              if (Number(row.year) !== Number(newTimer.currentYear)) continue;
              lineScores[row.lu_id] = Number(row.score) || 0;
              if (row.skipped) skippedLines[row.lu_id] = [0];
              const line = row.line_json;
              if (line && typeof line === 'object' && Object.keys(line).length > 0) {
                linesByLU[row.lu_id] = line;
              }
              if (Array.isArray(row.card_states_json) && row.card_states_json.some(Boolean)) {
                revealedCards[row.lu_id] = Object.fromEntries(row.card_states_json
                  .flatMap((card, index) => card ? [[String(index), card]] : []));
              } else {
                const answers = (eventAnswerRows || []).filter(answer =>
                  answer.lu_id === row.lu_id && Number(answer.year) === Number(row.year));
                if (answers.length) revealedCards[row.lu_id] = Object.fromEntries(answers.map(answer => [
                  String(answer.card_index), {
                    revealed: !answer.skipped,
                    skipped: !!answer.skipped,
                    correct: !!answer.is_correct,
                    points: Number(answer.points) || 0,
                    selectedAnswers: answer.selected_answers_json || [],
                  },
                ]));
              }
            }
            restoredEvents = { ...st.events, lineScores, historyByYear, linesByLU, skippedLines, revealedCards };
          }

          // Подтверждённые полевые работы из БД дополняют локальный черновик.
          const restoredFieldWork = restoreFieldWorkRows(st.fieldWork, fieldWorkRows);

          // Карточки итогов также читаются из БД после успешного сохранения.
          let restoredResults = st.results;
          if ((resultRows || []).length > 0) {
            const cardsByLU = { ...st.results.cardsByLU };
            for (const row of resultRows) {
              if (row.card_json && typeof row.card_json === 'object') cardsByLU[row.lu_id] = row.card_json;
            }
            restoredResults = {
              ...st.results,
              cardsByLU,
              finalScore: Object.values(cardsByLU).reduce((s, c) => s + (c.roi || 0), 0),
            };
          }

          const baseGame = Number(st.game.currentYear) === Number(newTimer.currentYear)
            ? st.game : { ...st.game, currentScreen: null, currentLUProgress: {} };
          const restoredGame = restoreStageProgress(baseGame, newTimer.currentYear,
            researchRows, eventsRows, fieldWorkRows);
          const stage = restoredGame.currentLUProgress[currentLU?.cellRef] || {};
          const inferredScreen = stage.fieldWorkCompleted ? 'results'
            : stage.eventsCompleted ? 'field_work'
              : stage.researchCompleted ? 'events' : null;

          return {
            globalTimer: newTimer,
            game:        { ...restoredGame, currentYear: newTimer.currentYear,
              currentScreen: restoredGame.currentScreen ?? inferredScreen },
            gridCells:   { owned, allTeams },
            auctions:    { ...st.auctions, active: activeAuctions },
            player:      budget != null ? { ...st.player, budget } : st.player,
            licenseUnits: { ...st.licenseUnits, current: currentLU,
              owned: Array.isArray(luCardIds) && luCardIds.length
                ? resolveLicenseUnits(st.player.sessionConfig?.luCards)
                  .filter(card => luCardIds.includes(card.id))
                : st.licenseUnits.owned },
            research:    restoredResearch,
            cellScenarios: normalizeCompanyPlotScenarios(scenarios ?? st.cellScenarios, owned),
            events:      restoredEvents,
            fieldWork:   restoredFieldWork,
            results:     restoredResults,
            otherTeamsScene: _mergeSceneFromCells(allTeams, myId, st.otherTeamsScene),
          };
        });
        if (pendingChanges.length) {
          useGameStore.setState(st => restoreLiveTeamState(st,
            applyTeamChanges(teamSnapshot(st), pendingChanges), timer?.currentYear ?? st.globalTimer.currentYear) || st);
        }
        useGameStore.setState(st => {
          const research = applyCompanyPlotProgress(st.research, st.gridCells.owned);
          const cellScenarios = normalizeCompanyPlotScenarios(st.cellScenarios, st.gridCells.owned);
          return research === st.research && cellScenarios === st.cellScenarios
            ? st : { research, cellScenarios };
        });
        if (earlyTeamState && Number(earlyTeamState.revision) > Number(serverRevision || 0)) {
          useGameStore.setState(st => restoreLiveTeamState(st,
            applyTeamChanges(earlyTeamState.state, pendingChanges), timer?.currentYear ?? st.globalTimer.currentYear) || st);
          snapshotRevision = Number(earlyTeamState.revision);
          recoveryBaseline = earlyTeamState.state;
        }
        earlyTeamState = null;
        snapshotRevision = Math.max(snapshotRevision, Number(serverRevision) || 0);
        if (recoveringConnection && Number(timer?.currentYear) === 3 && refusalDecision) {
          useGameStore.setState({ companyExchangeRecovery: refusalDecision.exchange_status });
        }
        const refusalYear = Number(timer?.currentYear);
        const keepCount = refusalYear === 3 ? 2 : refusalYear === 5 ? 1 : null;
        const ownedCount = Object.keys(useGameStore.getState().gridCells.owned || {}).length;
        if (recoveringConnection && refusalYear === 5 && fifthYearRefusal && ownedCount <= 1) {
          useGameStore.setState({ postRefusalGeologyRecoveryRef:
            Object.keys(useGameStore.getState().gridCells.owned || {})[0] || '' });
        }
        if (recoveringConnection && keepCount !== null && ownedCount > keepCount
            && (refusalWindow || timer?.pendingRefusal
              || (timer?.phase === 'RESULTS' && timer?.timeRemaining <= 0))) {
          useGameStore.setState({ navigateToRefusal: true });
        }
        snapshotReady = true;
        hasSynchronized = true;
        if (retrySnapshotTimer) {
          clearTimeout(retrySnapshotTimer);
          retrySnapshotTimer = null;
        }
        clearConnectionTimers();
        useGameStore.setState({ connectionStatus: 'connected' });
        applyingFullState = false;
        if (retryReadyTimer) clearTimeout(retryReadyTimer);
        retryReadyTimer = setTimeout(() => {
          retryReadyTimer = null;
          const state = useGameStore.getState();
          if (activeSocket.connected && state.results.yearEnd?.step === 'waiting'
              && state.results.yearEnd.year === state.globalTimer.currentYear
              && !state.globalTimer.pendingRefusal) {
            activeSocket.emit('year:ready', { year: state.globalTimer.currentYear });
          }
        }, 200);
        queueChanges(diffTeamState(recoveryBaseline, teamSnapshot(useGameStore.getState())));
        flushChanges();
      },

      onBudgetUpdated: ({ budget }) => {
        if (budget == null) return;
        useGameStore.setState(st => ({ player: { ...st.player, budget } }));
      },

      onGameOver: () => {
        useGameStore.setState(st => ({ game: { ...st.game, status: 'FINISHED' } }));
      },

      onFieldworkTeamUpdate: ({ teamId: changedTeamId, cellRef, year, avgRank, mobWorkId }) => {
        if (changedTeamId === useGameStore.getState().player.teamId) return;
        useGameStore.setState(st => {
          const prev = st.otherTeamsScene[cellRef] || { metaByYear: {}, evScoreByYear: {} };
          return {
            otherTeamsScene: {
              ...st.otherTeamsScene,
              [cellRef]: {
                ...prev,
                metaByYear: {
                  ...prev.metaByYear,
                  [year]: { ...(prev.metaByYear[year] || {}), avgRank, ...(mobWorkId ? { mobWorkId } : {}) },
                },
              },
            },
          };
        });
      },

      onEventsTeamUpdate: ({ teamId: changedTeamId, cellRef, year, evScore }) => {
        if (changedTeamId === useGameStore.getState().player.teamId) return;
        useGameStore.setState(st => {
          const prev = st.otherTeamsScene[cellRef] || { metaByYear: {}, evScoreByYear: {} };
          return {
            otherTeamsScene: {
              ...st.otherTeamsScene,
              [cellRef]: {
                ...prev,
                evScoreByYear: {
                  ...prev.evScoreByYear,
                  [year]: evScore,
                },
              },
            },
          };
        });
      },

      onTeamJoined:  ({ teamName }) => console.log(`🟢 ${teamName} joined`),
      onTeamOffline: ({ teamName }) => console.log(`🔴 ${teamName} offline`),
      onTeamKicked: () => {
        clearConnectionTimers();
        clearTimerClock();
        useGameStore.setState({ connectionStatus: 'kicked' });
      },

      onConnect: () => {
        connectedRef.current = true;
        snapshotReady = false;
        if (syncFallbackTimer) clearTimeout(syncFallbackTimer);
        if (!hasSynchronized) useGameStore.setState({ connectionStatus: 'syncing' });
        console.log('✅ WS connected — таймер с сервера');
        const socket = getSocket();
        if (socket) {
          // Сервер сам присылает state:full при подключении. Повторяем запрос
          // только если первоначальная синхронизация не дошла до клиента.
          syncFallbackTimer = setTimeout(() => {
            syncFallbackTimer = null;
            if (socket.connected && !snapshotReady) socket.emit('request_full_state');
          }, 5000);
        }
      },

      onDisconnect: (reason) => {
        connectedRef.current = false;
        snapshotReady = false;
        clearConnectionTimers();
        if (reason === 'io client disconnect') return;
        if (useGameStore.getState().connectionStatus === 'kicked') return;
        if (hasSynchronized) {
          useGameStore.setState({ connectionStatus: 'reconnecting' });
          disconnectNoticeTimer = setTimeout(() => {
            disconnectNoticeTimer = null;
            if (!snapshotReady && useGameStore.getState().connectionStatus === 'reconnecting') {
              useGameStore.setState({ connectionStatus: 'offline' });
            }
          }, RECONNECT_NOTICE_DELAY_MS);
        }
        // Socket.IO не повторяет соединение автоматически после серверного disconnect.
        if (reason === 'io server disconnect') {
          const socket = getSocket();
          setTimeout(() => {
            if (socket && getSocket() === socket && !socket.connected
                && !['kicked', 'revoked'].includes(useGameStore.getState().connectionStatus)) socket.connect();
          }, 1000);
        }
        console.log('🔴 WS disconnected');
      },
      onError: (err) => {
        if (err.message === 'TEAM_REMOVED' || err.message === 'INVALID_TOKEN' || err.message === 'SESSION_MISMATCH') {
          clearConnectionTimers();
          clearTimerClock();
          useGameStore.setState({ connectionStatus: err.message === 'TEAM_REMOVED' ? 'kicked' : 'revoked' });
          getSocket()?.disconnect();
        }
      },
    });

    const unsubscribeSnapshot = useGameStore.subscribe((st, prev) => {
      if (applyingFullState) return;
      if (st.globalTimer.currentYear === prev.globalTimer.currentYear
          && st.research === prev.research && st.events === prev.events
          && st.fieldWork === prev.fieldWork && st.results === prev.results
          && st.statistics === prev.statistics && st.licenseUnits === prev.licenseUnits
          && st.cellScenarios === prev.cellScenarios
          && st.cellScenariosProcessedYear === prev.cellScenariosProcessedYear
          && st.auctions.completed === prev.auctions.completed
          && st.game.currentLUProgress === prev.game.currentLUProgress
          && st.game.status === prev.game.status) return;
      queueChanges(diffTeamState(teamSnapshot(prev), teamSnapshot(st)));
    });

    // При возврате на вкладку — переподключаемся если сокет упал
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const socket = getSocket();
      if (!socket) return;
      if (!socket.connected) {
        console.log('👁 Tab visible — reconnecting socket');
        socket.connect();
      } else {
        // Сокет жив — всё равно синхронизируем состояние
        socket.emit('request_full_state');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      disposed = true;
      clearTimerClock();
      clearConnectionTimers();
      if (retrySnapshotTimer) clearTimeout(retrySnapshotTimer);
      if (retryReadyTimer) clearTimeout(retryReadyTimer);
      unsubscribeSnapshot();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      disconnectSocket();
      connectedRef.current = false;
    };
  // Важно: зависимость от token и sessionId — при обновлении страницы
  // persist восстанавливает их, useEffect запускается заново
  }, [token, sessionId, teamId]);
}

// Извлекает fieldworkByYear из данных ячеек других команд
// и мёржит в текущий otherTeamsScene, не затирая данные от fieldwork:team_update
function _mergeSceneFromCells(cells, myId, prevScene) {
  const next = Object.fromEntries(Object.entries(prevScene || {})
    .filter(([ref]) => cells?.[ref]?.ownedByTeamId && cells[ref].ownedByTeamId !== myId));
  Object.entries(cells || {}).forEach(([ref, cell]) => {
    if (!cell?.ownedByTeamId || cell.ownedByTeamId === myId) return;
    if (!cell.fieldworkByYear || !Object.keys(cell.fieldworkByYear).length) return;
    const prev = next[ref] || { metaByYear: {}, evScoreByYear: {} };
    next[ref] = {
      ...prev,
      metaByYear: { ...cell.fieldworkByYear, ...prev.metaByYear },
    };
  });
  return next;
}

function _fmt(a) {
  if (!a) return null;
  return {
    cellRef:            a.cell_ref          ?? a.cellRef,
    cellName:           a.cell_name         ?? a.cellName ?? `Участок ${a.cell_ref ?? a.cellRef}`,
    currentBid:         a.current_bid       ?? a.currentBid,
    currentBidTeamId:   a.leading_team_id   ?? a.currentBidTeamId,
    currentBidTeamName: a.leading_team_name ?? a.currentBidTeamName,
    startPrice:         a.start_price       ?? a.startPrice,
    participants:       a.participants      || [],
    bids:               (a.bids || []).map(b => ({
      teamId: b.team_id ?? b.teamId,
      teamName: b.team_name ?? b.teamName,
      amount: Number(b.amount),
      at: b.placed_at ?? b.at,
    })),
    participantDetails: (a.participantDetails || []).map(p => ({
      teamId: p.team_id ?? p.teamId,
      teamName: p.team_name ?? p.teamName,
    })),
    status:             a.status            || 'active',
  };
}
