export const hasStaleActiveEventYear = (events, year) =>
  (events?.ui?.year != null && Number(events.ui.year) !== Number(year))
  || Object.values(events?.linesByLU || {}).some(line =>
    line?.year != null && Number(line.year) !== Number(year));

export const resetEventCardsForNewYearState = (events, nextYear) => {
  const prevYear = nextYear - 1;
  const activeLines = Object.values(events.linesByLU || {});
  if (Number(events.ui?.year) === Number(nextYear)
      && !hasStaleActiveEventYear(events, nextYear)) return events;

  const archivePreviousYear = Number(events.ui?.year) === Number(prevYear)
    && activeLines.every(line => line?.year == null || Number(line.year) === Number(prevYear));
  const historyEntry = {
    linesByLU: { ...events.linesByLU },
    revealedCards: { ...events.revealedCards },
    lineScores: { ...events.lineScores },
    skippedLines: { ...events.skippedLines },
    totalMoneySpent: events.totalMoneySpent || 0,
  };
  const yearlyStats = { ...events.yearlyStats };
  if (archivePreviousYear) {
    yearlyStats[prevYear] = { ...(yearlyStats[prevYear] || {}) };
    Object.keys(events.lineScores || {}).forEach(luId => {
      yearlyStats[prevYear][luId] = { score: events.lineScores[luId] || 0 };
    });
  }

  return {
    ...events,
    linesByLU: {},
    revealedCards: {},
    lineScores: {},
    skippedLines: {},
    isCompleted: false,
    totalMoneySpent: 0,
    historyByYear: archivePreviousYear ? {
      ...(events.historyByYear || {}),
      [prevYear]: { ...(events.historyByYear?.[prevYear] || {}), ...historyEntry },
    } : events.historyByYear,
    yearlyStats,
    sessionUsedCardIds: events.sessionUsedCardIds || [],
    sessionUsedTopics: events.sessionUsedTopics || {},
    ui: { year: nextYear, activeLUId: null, openCard: null, selectedAnswers: [], flippedCards: [], cancelSource: null },
  };
};
