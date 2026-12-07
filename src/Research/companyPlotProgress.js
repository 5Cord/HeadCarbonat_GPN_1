import { BLOCKED_CELLS } from '../RegionMap/blockedCells.js';

const companyRefs = new Set(BLOCKED_CELLS.company);
export const COMPANY_COMPLETED_WORKS = ['srr_3d', '1pr'];
export const COMPANY_UNAVAILABLE_COLUMNS = ['srr_2d', 'srr_3d', '1pr'];

export const isCompanyPlot = (cellRef) => companyRefs.has(cellRef);

const emptyProgress = () => ({
  blockedColumns: [], mobilizedColumns: [], columnsByYear: {},
  skippedYears: [], completedYears: [], purchasedWorks: [],
  purchasedWorksByYear: {}, purchasedCellsByYear: {}, successRatesByYear: {},
  totalSpent: 0, purchasedCells: {}, successRates: {},
});

export function normalizeCompanyPlotScenarios(scenarios, ownedCells) {
  let updated = scenarios || {};
  for (const cellRef of Object.keys(ownedCells || {})) {
    if (!isCompanyPlot(cellRef)) continue;
    const scenario = updated[cellRef] || {};
    if (scenario.workId === '1pr' && scenario.srrWorkId === 'srr_3d') continue;
    if (updated === scenarios) updated = { ...updated };
    updated[cellRef] = { ...scenario, workId: '1pr', srrWorkId: 'srr_3d', isCompanyCell: true };
  }
  return updated;
}

export function applyCompanyPlotProgress(research, ownedCells) {
  const progressByLU = { ...(research.progressByLU || {}) };
  let changed = false;
  for (const cellRef of Object.keys(ownedCells || {})) {
    if (!isCompanyPlot(cellRef)) continue;
    const current = progressByLU[cellRef] || emptyProgress();
    const blockedColumns = [...new Set([...(current.blockedColumns || []), ...COMPANY_UNAVAILABLE_COLUMNS])];
    if (current.companyCompletedWorks?.join(',') === COMPANY_COMPLETED_WORKS.join(',')
        && (current.blockedColumns || []).length === blockedColumns.length
        && blockedColumns.every(column => current.blockedColumns?.includes(column))) continue;
    progressByLU[cellRef] = {
      ...current,
      blockedColumns,
      companyCompletedWorks: [...COMPANY_COMPLETED_WORKS],
    };
    changed = true;
  }
  return changed ? { ...research, progressByLU } : research;
}
