import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCompanyPlotProgress, normalizeCompanyPlotScenarios } from '../src/Research/companyPlotProgress.js';

test('restores completed company work from team ownership without adding purchase cost', () => {
  const research = { progressByLU: { D8: { totalSpent: 42, columnsByYear: { 4: '3r' } } } };
  const owned = { D8: { cellRef: 'D8' }, B2: { cellRef: 'B2' } };
  const restored = applyCompanyPlotProgress(research, owned);
  assert.deepEqual(restored.progressByLU.D8.companyCompletedWorks, ['srr_3d', '1pr']);
  assert.deepEqual(restored.progressByLU.D8.blockedColumns, ['srr_2d', 'srr_3d', '1pr']);
  assert.equal(restored.progressByLU.D8.totalSpent, 42);
  assert.deepEqual(restored.progressByLU.D8.columnsByYear, { 4: '3r' });
  assert.equal(restored.progressByLU.B2, undefined);
  assert.strictEqual(applyCompanyPlotProgress(restored, owned), restored);
});

test('does not create company progress for another team', () => {
  const research = { progressByLU: {} };
  assert.strictEqual(applyCompanyPlotProgress(research, { B2: { cellRef: 'B2' } }), research);
  const acquired = applyCompanyPlotProgress(research, { D8: { cellRef: 'D8' } });
  assert.deepEqual(acquired.progressByLU.D8.columnsByYear, {});
  assert.deepEqual(acquired.progressByLU.D8.purchasedWorksByYear, {});
});

test('corrects older 2D scenario only for the team that owns the transferred plot', () => {
  const scenarios = { D8: { workId: '1pr', srrWorkId: 'srr_2d', rank: 2 }, D9: { workId: '1pr', srrWorkId: 'srr_2d' } };
  const corrected = normalizeCompanyPlotScenarios(scenarios, { D8: { cellRef: 'D8' } });
  assert.deepEqual(corrected.D8, { ...scenarios.D8, srrWorkId: 'srr_3d', isCompanyCell: true });
  assert.strictEqual(corrected.D9, scenarios.D9);
  assert.strictEqual(normalizeCompanyPlotScenarios(corrected, { D8: { cellRef: 'D8' } }), corrected);
});
