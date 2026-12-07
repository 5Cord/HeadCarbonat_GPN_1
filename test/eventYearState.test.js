import test from 'node:test';
import assert from 'node:assert/strict';
import { resetEventCardsForNewYearState } from '../src/Events/eventYearState.js';
import { restoreSavedTeamState } from '../src/teamSnapshotRestore.js';

test('existing score history does not keep opened cards in the next year', () => {
  const previous = {
    ui: { year: 1, openCard: { luId: 'G2', cardIndex: 0 } },
    linesByLU: { G2: { year: 1, cards: [{ id: 'first-year-card' }] } },
    revealedCards: { G2: { '0': { revealed: true } } },
    lineScores: { G2: 2 }, skippedLines: {}, totalMoneySpent: 10,
    historyByYear: { 1: { lineScores: { G2: 2 } } },
    yearlyStats: {}, sessionUsedCardIds: ['first-year-card'], sessionUsedTopics: {},
  };
  const next = resetEventCardsForNewYearState(previous, 2);
  assert.deepEqual(next.linesByLU, {});
  assert.deepEqual(next.revealedCards, {});
  assert.equal(next.ui.year, 2);
  assert.deepEqual(next.historyByYear[1].revealedCards, previous.revealedCards);
  assert.deepEqual(next.sessionUsedCardIds, ['first-year-card']);
  assert.equal(resetEventCardsForNewYearState(next, 2), next);
});

test('reconnect drops old card states even when the saved snapshot says year two', () => {
  const current = {
    research: {}, events: { linesByLU: {}, revealedCards: {}, historyByYear: {} },
    fieldWork: {}, results: {}, statistics: {}, licenseUnits: {},
    cellScenarios: {}, auctions: {}, game: { currentScreen: 'events', currentLUProgress: {} },
  };
  const saved = {
    year: 2,
    events: { ui: { year: 1 }, linesByLU: {}, revealedCards: { G2: { '0': { revealed: true } } } },
  };
  const restored = restoreSavedTeamState(current, saved, 2);
  assert.deepEqual(restored.events.revealedCards, {});
  assert.equal(restored.events.ui.year, 2);
});
