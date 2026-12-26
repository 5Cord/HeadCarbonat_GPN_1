import { hasStaleActiveEventYear } from './Events/eventYearState.js';

export const restoreSavedTeamState = (state, saved, currentYear) => {
  if (!saved) return {};
  const sameYear = saved.year == null || currentYear == null || Number(saved.year) === Number(currentYear);
  const sameEventYear = sameYear && (currentYear == null || !hasStaleActiveEventYear(saved.events, currentYear));
  const events = { ...state.events, ...saved.events };
  const fieldWork = { ...state.fieldWork, ...saved.fieldWork };
  const research = { ...state.research, ...saved.research };
  const results = { ...state.results, ...saved.results };

  return {
    research: sameYear ? research : { ...research, selectionDraft: null },
    events: sameEventYear ? events : {
      ...events, linesByLU: {}, revealedCards: {}, lineScores: {}, skippedLines: {},
      isCompleted: false, ui: { year: currentYear, activeLUId: null, openCard: null,
        selectedAnswers: [], flippedCards: [], cancelSource: null },
    },
    fieldWork: sameYear ? fieldWork : { ...fieldWork, ui: { year: currentYear, activeLUId: null, pendingSelection: null } },
    results: sameYear ? results : { ...results, yearEnd: null },
    statistics: saved.statistics || state.statistics,
    licenseUnits: saved.licenseUnits || state.licenseUnits,
    cellScenarios: saved.cellScenarios || state.cellScenarios,
    cellScenariosProcessedYear: saved.cellScenariosProcessedYear ?? state.cellScenariosProcessedYear,
    auctions: {
      ...state.auctions,
      completed: saved.completedAuctions || state.auctions.completed,
    },
    game: {
      ...state.game,
      ...saved.game,
      currentYear: currentYear ?? state.game.currentYear,
      status: state.game.status,
      currentScreen: sameEventYear ? saved.game?.currentScreen ?? state.game.currentScreen : null,
      currentLUProgress: sameEventYear ? saved.game?.currentLUProgress || state.game.currentLUProgress : {},
    },
  };
};

// A teammate's snapshot may arrive after this browser has already entered a new year.
// Keep navigation local while still applying their current-year progress.
export const restoreLiveTeamState = (state, saved, currentYear) => {
  if (saved?.year != null && Number(saved.year) < Number(currentYear)) return null;
  const restored = restoreSavedTeamState(state, saved, currentYear);
  return {
    ...restored,
    game: { ...restored.game, currentScreen: state.game.currentScreen },
  };
};

export const restoreFieldWorkRows = (fieldWork, rows) => {
  if (!rows?.length) return fieldWork;
  const selectionsByLU = { ...(fieldWork.selectionsByLU || {}) };
  const totalSpentByYear = { ...(fieldWork.totalSpentByYear || {}) };
  const serverSpentByYear = {};
  for (const row of rows) {
    const year = Number(row.year);
    if (!row.lu_id || !Number.isInteger(year) || year < 1 || year > 10) continue;
    const selections = row.selections_raw_json && typeof row.selections_raw_json === 'object'
      ? row.selections_raw_json : {};
    const cost = Number(row.total_cost) || 0;
    const previous = selectionsByLU[row.lu_id] || {};
    if (row.completed === false) {
      selectionsByLU[row.lu_id] = {
        ...previous,
        draftSelectionsByYear: { ...(previous.draftSelectionsByYear || {}), [year]: selections },
      };
      continue;
    }
    selectionsByLU[row.lu_id] = {
      ...previous,
      selectionsByYear: { ...(previous.selectionsByYear || {}), [year]: selections },
      draftSelectionsByYear: { ...(previous.draftSelectionsByYear || {}), [year]: selections },
      metaByYear: {
        ...(previous.metaByYear || {}),
        [year]: { totalCost: cost, qualityScore: row.quality_score, avgRank: row.avg_rank },
      },
      totalCost: cost,
      qualityScore: row.quality_score,
      avgRank: row.avg_rank,
    };
    serverSpentByYear[year] = (serverSpentByYear[year] || 0) + cost;
  }
  for (const [year, cost] of Object.entries(serverSpentByYear)) {
    totalSpentByYear[year] = Math.max(Number(totalSpentByYear[year]) || 0, cost);
  }
  return {
    ...fieldWork,
    selectionsByLU,
    totalSpentByYear,
    totalSpent: Math.max(Number(fieldWork.totalSpent) || 0,
      Object.values(totalSpentByYear).reduce((sum, cost) => sum + (Number(cost) || 0), 0)),
  };
};

// The server's purchase ledger wins over an older browser snapshot. In
// particular, a teammate can save a progress snapshot before receiving all
// purchases made by the other player.
export const reconcileResearchPurchases = (research, purchaseRows, currentYear) => {
  if (!purchaseRows?.length) return research;
  const rowsByLU = new Map();
  for (const row of purchaseRows) {
    if (!rowsByLU.has(row.lu_id)) rowsByLU.set(row.lu_id, new Map());
    const byYear = rowsByLU.get(row.lu_id);
    const year = Number(row.year);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(row);
  }

  const progressByLU = { ...(research.progressByLU || {}) };
  for (const [luId, byYear] of rowsByLU) {
    const progress = progressByLU[luId] || {};
    const purchasedWorksByYear = {};
    const purchasedCellsByYear = {};
    const spentByYear = {};
    for (const [year, rows] of byYear) {
      const existing = progress.purchasedWorksByYear?.[year] || [];
      const cells = progress.purchasedCellsByYear?.[year] || {};
      const works = rows.map(row => {
        const id = `${row.work_id}-${row.mob_id}`;
        const old = existing.find(work => (typeof work === 'string' ? work : work.id) === id) || cells[id] || {};
        return {
          ...(typeof old === 'object' ? old : {}), id,
          name: `${row.work_name} | ${row.mob_name}`,
          baseCost: Number(row.cost) || 0,
          workType: row.work_id,
          mobilizationType: row.mob_id,
          metadata: { ...(old.metadata || {}), cellKey: id, year },
        };
      });
      purchasedWorksByYear[year] = works;
      purchasedCellsByYear[year] = Object.fromEntries(works.map(work => [work.id, work]));
      spentByYear[year] = works.reduce((sum, work) => sum + work.baseCost, 0);
    }
    progressByLU[luId] = {
      ...progress, purchasedWorksByYear, purchasedCellsByYear, spentByYear,
      purchasedWorks: Object.values(purchasedWorksByYear).flat(),
      purchasedCells: purchasedCellsByYear[currentYear] || {},
      totalSpent: Object.values(spentByYear).reduce((sum, cost) => sum + (Number(cost) || 0), 0),
    };
  }
  return { ...research, progressByLU };
};

export const restoreStageProgress = (game, year, researchRows, eventsRows, fieldWorkRows) => {
  const currentLUProgress = { ...(game.currentLUProgress || {}) };
  const mark = (luId, flags) => {
    if (!luId) return;
    currentLUProgress[luId] = { ...(currentLUProgress[luId] || {}), ...flags };
  };
  for (const row of researchRows || []) {
    if (Number(row.year) === Number(year) && (row.completed || row.skipped)) {
      mark(row.lu_id, { researchCompleted: true });
    }
  }
  for (const row of eventsRows || []) {
    if (Number(row.year) === Number(year) && (row.completed || row.skipped)) {
      mark(row.lu_id, { researchCompleted: true, eventsCompleted: true });
    }
  }
  for (const row of fieldWorkRows || []) {
    if (Number(row.year) === Number(year) && row.completed) {
      mark(row.lu_id, { researchCompleted: true, eventsCompleted: true, fieldWorkCompleted: true });
    }
  }
  return { ...game, currentLUProgress };
};
