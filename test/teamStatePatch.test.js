import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTeamChanges, diffTeamState } from '../src/teamStatePatch.js';

test('independent teammates update separate LUs without replacing one another', () => {
  const initial = { year: 2, research: { progressByLU: {} }, events: { revealedCards: {} } };
  const first = { ...initial, research: { progressByLU: { A2: { completedYears: [2] } } } };
  const second = { ...initial, events: { revealedCards: { B3: { 0: { revealed: true, points: 2 } } } } };
  const combined = applyTeamChanges(applyTeamChanges(initial, diffTeamState(initial, first)),
    diffTeamState(initial, second));
  assert.deepEqual(combined.research.progressByLU.A2.completedYears, [2]);
  assert.equal(combined.events.revealedCards.B3[0].points, 2);
});

test('a refresh replays only unsent local changes on the latest server state', () => {
  const stale = { game: { currentScreen: 'research' }, fieldWork: { selectionsByLU: {} } };
  const local = { ...stale, fieldWork: { selectionsByLU: { A2: { draftSelectionsByYear: { 2: { cardA: 1 } } } } } };
  const server = { game: { currentScreen: 'results' }, fieldWork: { selectionsByLU: {} } };
  const restored = applyTeamChanges(server, diffTeamState(stale, local));
  assert.equal(restored.game.currentScreen, 'results');
  assert.equal(restored.fieldWork.selectionsByLU.A2.draftSelectionsByYear[2].cardA, 1);
});
