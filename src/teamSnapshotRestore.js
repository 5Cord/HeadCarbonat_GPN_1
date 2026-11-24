export const restoreSavedTeamState = (state, saved, currentYear) => {
  if (!saved) return {};
  const sameYear = saved.year == null || currentYear == null || Number(saved.year) === Number(currentYear);
  const sameEventYear = sameYear && (currentYear == null || Object.values(saved.events?.linesByLU || {})
    .every(line => line?.year == null || Number(line.year) === Number(currentYear)));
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
