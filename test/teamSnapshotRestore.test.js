import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreSavedTeamState, restoreLiveTeamState, restoreFieldWorkRows, restoreStageProgress, reconcileResearchPurchases } from '../src/teamSnapshotRestore.js';

test('server purchases repair stale team research totals and work lists', () => {
  const research = { progressByLU: { A2: {
    purchasedWorksByYear: { 3: [{ id: 'rw1-srr', baseCost: 5 }] },
    purchasedCellsByYear: { 3: { 'rw1-srr': { id: 'rw1-srr' } } },
    spentByYear: { 3: 5 }, totalSpent: 5,
  } } };
  const purchases = [
    { lu_id: 'A2', year: 3, work_id: 'rw1', mob_id: 'srr', work_name: 'Работа 1', mob_name: 'СРР', cost: 505 },
    { lu_id: 'A2', year: 3, work_id: 'rw2', mob_id: 'srr', work_name: 'Работа 2', mob_name: 'СРР', cost: 10 },
  ];
  const restored = reconcileResearchPurchases(research, purchases, 4).progressByLU.A2;
  assert.equal(restored.totalSpent, 515);
  assert.equal(restored.spentByYear[3], 515);
  assert.equal(restored.purchasedWorksByYear[3].length, 2);
  assert.deepEqual(restored.purchasedCells, {});
  assert.equal(research.progressByLU.A2.totalSpent, 5);
});

const state = () => ({
  research: { progressByLU: { A2: { completedYears: [2] } }, selectionDraft: null },
  events: { linesByLU: {}, revealedCards: {}, skippedLines: {}, lineScores: {}, sessionUsedCardIds: [] },
  fieldWork: { selectionsByLU: {} },
  results: { cardsByLU: {} },
  statistics: { yearlyData: {} },
  licenseUnits: { owned: [] },
  cellScenarios: {}, cellScenariosProcessedYear: 0,
  auctions: { active: {}, completed: {} },
  game: { currentScreen: 'events', currentLUProgress: {} },
});

test('server snapshot replaces stale local progress for the same team', () => {
  const current = state();
  current.events.sessionUsedCardIds = ['card-from-previous-year'];
  const saved = {
    research: { progressByLU: { A2: { completedYears: [] } } },
    events: { linesByLU: { A2: { cards: [{ id: 'card-1' }] } }, revealedCards: { A2: { '0-0': { revealed: true } } } },
    fieldWork: { selectionsByLU: { A2: { draftSelectionsByYear: { 2: { cardA: 1 } } } } },
    game: { currentScreen: 'research', currentLUProgress: { A2: { eventsCompleted: true } } },
  };
  const restored = restoreSavedTeamState(current, saved);
  assert.deepEqual(restored.research.progressByLU, saved.research.progressByLU);
  assert.deepEqual(restored.events.revealedCards, saved.events.revealedCards);
  assert.deepEqual(restored.fieldWork.selectionsByLU, saved.fieldWork.selectionsByLU);
  assert.equal(restored.game.currentScreen, 'research');
  assert.deepEqual(restored.game.currentLUProgress, saved.game.currentLUProgress);
  current.game.currentScreen = 'field_work';
  assert.equal(restoreSavedTeamState(current, saved).game.currentScreen, 'research');
});

test('live team updates preserve this player\'s open screen', () => {
  const current = state();
  current.game.currentScreen = 'region_map';
  const saved = {
    year: 3,
    game: { currentScreen: null, currentLUProgress: { A2: { researchCompleted: true } } },
  };
  const restored = restoreLiveTeamState(current, saved, 3);
  assert.equal(restored.game.currentScreen, 'region_map');
  assert.deepEqual(restored.game.currentLUProgress, saved.game.currentLUProgress);
});

test('a previous-year team update cannot return an open screen to the menu', () => {
  const current = state();
  current.game.currentScreen = 'research';
  const saved = { year: 3, game: { currentScreen: null, currentLUProgress: {} } };
  assert.equal(restoreLiveTeamState(current, saved, 4), null);
  assert.equal(current.game.currentScreen, 'research');
});

test('server snapshot wins over stale local event answers and field work drafts', () => {
  const current = state();
  current.events.revealedCards = { A2: { '0-0': { revealed: true, points: 2 } } };
  current.fieldWork.selectionsByLU = { A2: { draftSelectionsByYear: { 2: { cardA: 2 } } } };
  const saved = {
    events: { linesByLU: { A2: { cards: [] } }, revealedCards: {} },
    fieldWork: { selectionsByLU: { A2: { draftSelectionsByYear: { 2: { cardA: 1 } } } } },
    game: { currentScreen: 'research' },
  };
  const restored = restoreSavedTeamState(current, saved);
  assert.deepEqual(restored.events.revealedCards, saved.events.revealedCards);
  assert.deepEqual(restored.fieldWork.selectionsByLU, saved.fieldWork.selectionsByLU);
  assert.equal(restored.game.currentScreen, 'research');
});

test('confirmed field work from the server replaces a stale draft for that year only', () => {
  const local = {
    selectionsByLU: {
      A2: { draftSelectionsByYear: { 2: { cardA: 1 }, 3: { cardB: 2 } } },
    },
    totalSpent: 0, totalSpentByYear: {},
  };
  const restored = restoreFieldWorkRows(local, [
    { lu_id: 'A2', year: 2, completed: true, selections_raw_json: { cardA: 3 },
      total_cost: 50, quality_score: 75, avg_rank: 3 },
  ]);
  assert.deepEqual(restored.selectionsByLU.A2.selectionsByYear[2], { cardA: 3 });
  assert.deepEqual(restored.selectionsByLU.A2.draftSelectionsByYear[2], { cardA: 3 });
  assert.deepEqual(restored.selectionsByLU.A2.draftSelectionsByYear[3], { cardB: 2 });
  assert.equal(restored.totalSpent, 50);
  assert.deepEqual(local.selectionsByLU.A2.draftSelectionsByYear[2], { cardA: 1 });
});

test('an old-year snapshot cannot reopen event cards or stage flags', () => {
  const current = state();
  const saved = {
    year: 2,
    events: { linesByLU: { A2: { year: 2, cards: [{ id: 'old-card' }] } } },
    fieldWork: { selectionsByLU: { A2: { selectionsByYear: { 2: { cardA: 1 } } } } },
    game: { currentLUProgress: { A2: { eventsCompleted: true } } },
  };
  const restored = restoreSavedTeamState(current, saved, 3);
  assert.deepEqual(restored.events.linesByLU, {});
  assert.deepEqual(restored.events.revealedCards, {});
  assert.equal(restored.events.ui.year, 3);
  assert.deepEqual(restored.game.currentLUProgress, {});
  assert.deepEqual(restored.fieldWork.selectionsByLU, saved.fieldWork.selectionsByLU);
  assert.equal(restored.fieldWork.ui.year, 3);
  const legacySnapshot = { ...saved, year: undefined };
  assert.deepEqual(restoreSavedTeamState(current, legacySnapshot, 3).events.linesByLU, {});
});

test('unfinished field work from an older session restores as a draft', () => {
  const restored = restoreFieldWorkRows({ selectionsByLU: {}, totalSpent: 0 }, [
    { lu_id: 'A2', year: 2, completed: false, selections_raw_json: { cardA: 1 }, total_cost: 50 },
  ]);
  assert.deepEqual(restored.selectionsByLU.A2.draftSelectionsByYear[2], { cardA: 1 });
  assert.equal(restored.selectionsByLU.A2.selectionsByYear, undefined);
  assert.equal(restored.totalSpent, 0);
});

test('field work draft and open confirmation return after reconnect', () => {
  const current = state();
  current.game.currentScreen = null;
  const saved = {
    year: 2,
    game: { currentScreen: 'field_work' },
    fieldWork: {
      selectionsByLU: { A2: { draftSelectionsByYear: { 2: { cardA: 2 } } } },
      ui: { year: 2, activeLUId: 'A2', pendingSelection: { luId: 'A2', cardId: 'cardB', rank: 1 } },
    },
  };
  const restored = restoreSavedTeamState(current, saved, 2);
  assert.equal(restored.game.currentScreen, 'field_work');
  assert.deepEqual(restored.fieldWork, saved.fieldWork);

  const fromRows = restoreFieldWorkRows(restored.fieldWork, [
    { lu_id: 'A2', year: 2, completed: false, selections_raw_json: { cardA: 1 }, total_cost: 0 },
  ]);
  assert.deepEqual(fromRows.selectionsByLU.A2.draftSelectionsByYear[2], { cardA: 1 });
  assert.deepEqual(fromRows.ui, saved.fieldWork.ui);
});

test('results waiting window and team readiness restore with the session', () => {
  const current = state();
  current.game.currentScreen = null;
  const saved = {
    year: 2,
    game: { currentScreen: 'results' },
    results: {
      cardsByLU: {},
      yearEnd: { year: 2, step: 'waiting', readyCount: 1, totalCount: 2,
        readyTeamIds: ['team-1'], teams: [{ id: 'team-1', name: 'Первая', ready: true }] },
    },
  };
  const restored = restoreSavedTeamState(current, saved, 2);
  assert.equal(restored.game.currentScreen, 'results');
  assert.deepEqual(restored.results.yearEnd, saved.results.yearEnd);
});

test('completed second-year work restores access to results even without a browser snapshot', () => {
  const restored = restoreStageProgress({ currentLUProgress: {} }, 2,
    [{ lu_id: 'A2', year: 2, completed: true }],
    [{ lu_id: 'A2', year: 2, completed: true }],
    [{ lu_id: 'A2', year: 2, completed: true }]);
  assert.deepEqual(restored.currentLUProgress.A2, {
    researchCompleted: true, eventsCompleted: true, fieldWorkCompleted: true,
  });
  assert.equal(restored.currentLUProgress.B3, undefined);
});
