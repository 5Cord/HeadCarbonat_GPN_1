import test from 'node:test';
import assert from 'node:assert/strict';
import { isResearchDoneForYear, getResearchSelectionDraft, hasResearchPurchasesForSelection, restoreConfirmedResearchYears } from '../src/Research/researchData.js';

test('a purchased NIR column remains open until the team confirms that year', () => {
  const partial = { columnsByYear: { 2: 'srr_2d' }, purchasedWorksByYear: { 2: [{ id: 'rw1-srr_2d' }] } };
  assert.equal(isResearchDoneForYear(partial, 2), false);
  assert.equal(isResearchDoneForYear({ ...partial, completedYears: [2] }, 2), true);
  assert.equal(isResearchDoneForYear({ ...partial, skippedYears: [2] }, 2), true);
  assert.equal(isResearchDoneForYear({ ...partial, completedYears: [2] }, 3), false);
});

test('unfinished NIR selection survives a return to the screen for the same team and year', () => {
  const research = {
    progressByLU: {
      A2: { purchasedWorksByYear: { 2: [{ id: 'rw1-mun' }] }, successRates: { mun: 35 } },
      B2: { purchasedWorksByYear: { 2: [{ id: 'rw2-mun' }] }, successRates: { mun: 40 } },
    },
    selectionDraft: {
      year: 2, teamId: 'team-1', sessionId: 'session-1',
      selectedLUs: ['A2', 'B2'], selectedCol: 'mun', activeLURef: 'B2',
    },
  };
  const owned = { A2: {}, B2: {} };
  assert.deepEqual(getResearchSelectionDraft(research, 2, 'team-1', 'session-1', owned), {
    selectedLUs: ['A2', 'B2'], selectedCol: 'mun', activeLURef: 'B2',
  });
  assert.equal(research.progressByLU.A2.successRates.mun, 35);
  assert.equal(hasResearchPurchasesForSelection(research, 2, ['A2', 'B2']), true);
  assert.equal(hasResearchPurchasesForSelection(research, 3, ['A2', 'B2']), false);
  assert.deepEqual(getResearchSelectionDraft(research, 3, 'team-1', 'session-1', owned).selectedLUs, []);
  assert.deepEqual(getResearchSelectionDraft(research, 2, 'team-2', 'session-1', owned).selectedLUs, []);
  research.progressByLU.B2.completedYears = [2];
  assert.deepEqual(getResearchSelectionDraft(research, 2, 'team-1', 'session-1', owned), {
    selectedLUs: ['A2'], selectedCol: 'mun', activeLURef: 'A2',
  });
});

test('a purchased column is restored even if an earlier draft had cleared its highlight', () => {
  const research = {
    progressByLU: {
      A2: { columnsByYear: { 2: 'srr_2d' }, purchasedWorksByYear: { 2: [{ id: 'rw1-srr_2d' }] } },
    },
    selectionDraft: {
      year: 2, teamId: 'team-1', sessionId: 'session-1',
      selectedLUs: ['A2'], selectedCol: null, activeLURef: 'A2',
    },
  };
  assert.equal(getResearchSelectionDraft(research, 2, 'team-1', 'session-1', { A2: {} }).selectedCol, 'srr_2d');
  assert.equal(hasResearchPurchasesForSelection(research, 2, ['A2']), true);
});

test('server confirmation restores completed NIR after reload without losing local purchases', () => {
  const purchase = { id: 'rw1-srr_2d', mobilizationType: 'srr_2d' };
  const local = {
    progressByLU: {
      A2: {
        purchasedWorksByYear: { 2: [purchase] }, successRates: { srr_2d: 35 },
        columnsByYear: { 2: 'srr_2d' }, completedYears: [],
      },
    },
    selectionDraft: { year: 2, selectedLUs: ['A2'] },
  };
  const restored = restoreConfirmedResearchYears(local, [
    { lu_id: 'A2', year: 2, column_id: 'srr_2d', completed: true, skipped: false },
  ]);
  assert.equal(isResearchDoneForYear(restored.progressByLU.A2, 2), true);
  assert.deepEqual(restored.progressByLU.A2.purchasedWorksByYear[2], [purchase]);
  assert.equal(restored.progressByLU.A2.successRates.srr_2d, 35);
  assert.equal(isResearchDoneForYear(local.progressByLU.A2, 2), false);
  assert.equal(isResearchDoneForYear(restoreConfirmedResearchYears(local, [
    { lu_id: 'A2', year: 2, completed: false, skipped: false },
  ]).progressByLU.A2, 2), false);
});
