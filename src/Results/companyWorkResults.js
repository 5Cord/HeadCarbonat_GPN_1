import { isCompanyPlot, COMPANY_COMPLETED_WORKS } from '../Research/companyPlotProgress.js';

// Transferred company plots always include these completed works.
export function getCompanyWorkResults(cellRef, ownedCells) {
  if (!isCompanyPlot(cellRef) || !ownedCells?.[cellRef]) return [];
  return COMPANY_COMPLETED_WORKS;
}
