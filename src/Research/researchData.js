
export const isResearchDoneForYear = (progress, year) =>
  (progress?.skippedYears || []).includes(year) || (progress?.completedYears || []).includes(year);

export const hasResearchPurchasesForSelection = (research, year, selectedLUs) =>
  selectedLUs.some(ref => (research.progressByLU?.[ref]?.purchasedWorksByYear?.[year] || []).length > 0);

export const restoreConfirmedResearchYears = (research, rows) => {
  if (!rows?.length) return research;
  const progressByLU = { ...(research.progressByLU || {}) };
  for (const row of rows) {
    if (!row.completed && !row.skipped) continue;
    const year = Number(row.year);
    if (!row.lu_id || !Number.isInteger(year) || year < 1 || year > 10) continue;
    const progress = progressByLU[row.lu_id] || {};
    progressByLU[row.lu_id] = {
      ...progress,
      completedYears: row.completed
        ? [...new Set([...(progress.completedYears || []), year])]
        : progress.completedYears || [],
      skippedYears: row.skipped
        ? [...new Set([...(progress.skippedYears || []), year])]
        : progress.skippedYears || [],
      columnsByYear: row.column_id
        ? { ...(progress.columnsByYear || {}), [year]: row.column_id }
        : progress.columnsByYear || {},
    };
  }
  return { ...research, progressByLU };
};

export const restoreSuccessfulResearchColumns = (research, purchases, researchRows, eventRows, currentYear) => {
  const scoreByYearAndLU = new Map((eventRows || []).map(row => [
    `${row.lu_id}:${row.year}`, Number(row.score) || 0,
  ]));
  const skipped = new Set((researchRows || []).filter(row => row.skipped)
    .map(row => `${row.lu_id}:${row.year}`));
  const blockedByLU = new Map();
  const add = (luId, year, columnId) => {
    if (!luId || !columnId || Number(year) >= Number(currentYear)
        || skipped.has(`${luId}:${year}`)
        || (scoreByYearAndLU.get(`${luId}:${year}`) ?? 0) < 0) return;
    if (!blockedByLU.has(luId)) blockedByLU.set(luId, new Set());
    blockedByLU.get(luId).add(columnId);
  };
  (purchases || []).forEach(row => add(row.lu_id, row.year, row.mob_id));
  (researchRows || []).forEach(row => add(row.lu_id, row.year, row.column_id));
  const progressByLU = Object.fromEntries(Object.entries(research.progressByLU || {}).map(([luId, progress]) => [
    luId, { ...progress, blockedColumns: [...(blockedByLU.get(luId) || [])] },
  ]));
  for (const [luId, columns] of blockedByLU) {
    const progress = progressByLU[luId] || {};
    progressByLU[luId] = {
      ...progress,
      blockedColumns: [...columns],
    };
  }
  return { ...research, progressByLU };
};

export const getResearchSelectionDraft = (research, year, teamId, sessionId, ownedCells) => {
  const draft = research?.selectionDraft;
  if (draft?.year !== year || draft?.teamId !== teamId || draft?.sessionId !== sessionId) {
    return { selectedLUs: [], selectedCol: null, activeLURef: null };
  }
  const selectedLUs = (draft.selectedLUs || []).filter(ref =>
    ownedCells[ref] && !isResearchDoneForYear(research.progressByLU?.[ref], year));
  const purchasedColumns = [...new Set(selectedLUs.flatMap(ref => {
    const progress = research.progressByLU?.[ref];
    return (progress?.purchasedWorksByYear?.[year] || []).length && progress.columnsByYear?.[year]
      ? [progress.columnsByYear[year]] : [];
  }))];
  return {
    selectedLUs,
    selectedCol: selectedLUs.length
      ? purchasedColumns.length === 1 ? purchasedColumns[0] : draft.selectedCol ?? null
      : null,
    activeLURef: selectedLUs.includes(draft.activeLURef) ? draft.activeLURef : selectedLUs[0] ?? null,
  };
};

export const RESEARCH_WORKS = [
  {
    id: 'rw1',
    name: 'Анализ публикаций. Участие в конференциях для поиска идей и экспертов',
    cost: 5,
    successRates: {
      'srr_2d': 10,
      'srr_3d': 10,
      '1pr': 5,
      '2pr': 10,
      '3r': 5,
      '4r': 5,
      'drilling_5gs': 5,
      'drilling_6gs': 5,
      'drilling_7mzs': 5,
      'testing': 5,
      'mun': 5,
      'depression': 5,
      'bsko': 5,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw2',
    name: 'Статистика по региону, информация по аналогам и их ФЕС, ГФХ, истории разработки',
    cost: 10,
    successRates: {
      'srr_2d': 10,
      'srr_3d': 10,
      '1pr': 10,
      '2pr': 10,
      '3r': 5,
      '4r': 5,
      'drilling_5gs': 5,
      'drilling_6gs': 5,
      'drilling_7mzs': 5,
      'testing': 5,
      'mun': 5,
      'depression': 5,
      'bsko': 5,
      'ppd': 5,
      '3bs': 5
    }
  },
  {
    id: 'rw3',
    name: 'Поиск и проведение исследований на историческом керне',
    cost: 15,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 5,
      '3r': 5,
      '4r': 5,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw4',
    name: 'Обработка и интерпретация данных по историческим СРР в пределах участка',
    cost: 25,
    successRates: {
      'srr_2d': 20,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 0,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw5',
    name: 'Сейсмогеол. и концепт. модели с оценкой рисков, ВОРБ и неопределенностей',
    cost: 50,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 10,
      '2pr': 10,
      '3r': 10,
      '4r': 15,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw6',
    name: 'Программа ГРР на основе ВОРБ, MEFS, гипотез и работы с геол. неопределенностями',
    cost: 25,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 10,
      '2pr': 10,
      '3r': 10,
      '4r': 10,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw7',
    name: 'Геол. съемка с аэрофотоснимками для картирования рельефа',
    cost: 20,
    successRates: {
      'srr_2d': 10,
      'srr_3d': 20,
      '1pr': 0,
      '2pr': 0,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw8',
    name: 'Геохимическая съемка в пределах участка',
    cost: 30,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 5,
      '2pr': 5,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw9',
    name: 'Гравиразведка, магниторазведка, электроразведка на участке',
    cost: 100,
    successRates: {
      'srr_2d': 10,
      'srr_3d': 10,
      '1pr': 5,
      '2pr': 5,
      '3r': 5,
      '4r': 10,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw10',
    name: 'Дизайн полевых и скв. работ, МУН, ГРП. Модел-е ловушек для их идентификации.',
    cost: 5,
    successRates: {
      'srr_2d': 10,
      'srr_3d': 20,
      '1pr': 5,
      '2pr': 5,
      '3r': 10,
      '4r': 10,
      'drilling_5gs': 0,
      'drilling_6gs': 15,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 10,
      'depression': 0,
      'bsko': 5,
      'ppd': 0,
      '3bs': 0
    }
  },
  {
    id: 'rw11',
    name: 'Геомеханическая модель и предбуровые модели',
    cost: 25,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 10,
      '2pr': 10,
      '3r': 5,
      '4r': 5,
      'drilling_5gs': 10,
      'drilling_6gs': 15,
      'drilling_7mzs': 15,
      'testing': 5,
      'mun': 10,
      'depression': 10,
      'bsko': 10,
      'ppd': 10,
      '3bs': 10
    }
  },
  {
    id: 'rw12',
    name: 'Динамической прогноз по СРР. Создание петроупругой  модели и инверсия',
    cost: 25,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 5,
      '2pr': 10,
      '3r': 10,
      '4r': 15,
      'drilling_5gs': 0,
      'drilling_6gs': 0,
      'drilling_7mzs': 0,
      'testing': 0,
      'mun': 0,
      'depression': 0,
      'bsko': 0,
      'ppd': 0,
      '3bs': 10
    }
  },
  {
    id: 'rw13',
    name: '3D геологическая и гидродинамическая модели (в т.ч. секторные и DFN)',
    cost: 50,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 0,
      '3r': 5,
      '4r': 5,
      'drilling_5gs': 15,
      'drilling_6gs': 15,
      'drilling_7mzs': 10,
      'testing': 10,
      'mun': 10,
      'depression': 10,
      'bsko': 10,
      'ppd': 10,
      '3bs': 10
    }
  },
  {
    id: 'rw14',
    name: 'Специальные исследования керна, буровой химии, воды и кислот',
    cost: 10,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 0,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 5,
      'drilling_6gs': 5,
      'drilling_7mzs': 5,
      'testing': 0,
      'mun': 10,
      'depression': 5,
      'bsko': 15,
      'ppd': 10,
      '3bs': 0
    }
  },
  {
    id: 'rw15',
    name: 'Дизайн опытно-промышленных работ',
    cost: 15,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 0,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 10,
      'drilling_6gs': 10,
      'drilling_7mzs': 10,
      'testing': 15,
      'mun': 5,
      'depression': 15,
      'bsko': 15,
      'ppd': 15,
      '3bs': 0
    }
  },
  {
    id: 'rw16',
    name: 'Интерпретация ГДИС',
    cost: 5,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 0,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 10,
      'drilling_6gs': 10,
      'drilling_7mzs': 10,
      'testing': 15,
      'mun': 15,
      'depression': 5,
      'bsko': 10,
      'ppd': 15,
      '3bs': 15
    }
  },
  {
    id: 'rw17',
    name: 'Оперативное сопровождение бурения (сектор, расчеты, геонавигация), супервайзинг',
    cost: 5,
    successRates: {
      'srr_2d': 0,
      'srr_3d': 0,
      '1pr': 0,
      '2pr': 0,
      '3r': 0,
      '4r': 0,
      'drilling_5gs': 15,
      'drilling_6gs': 15,
      'drilling_7mzs': 15,
      'testing': 5,
      'mun': 5,
      'depression': 5,
      'bsko': 0,
      'ppd': 0,
      '3bs': 15
    }
  }
];

export const MOBILIZATION_WORKS = [
  { id: 'srr_2d', name: 'СРР 2D', cost: 300, round: 1, years: [1, 2, 3, 4], dependency: null },
  { id: 'srr_3d', name: 'СРР 3D', cost: 500, round: 1, years: [1, 2, 3, 4], dependency: null },
  { id: '1pr', name: 'Бурение скв. 1ПО (поисковая)', cost: 800, round: 1, years: [1, 2, 3, 4], dependency: null },
  { id: '3r', name: 'Бурение скв. 3P (разведочная)', cost: 800, round: 1, years: [4, 5], dependency: null },
  { id: 'drilling_5gs', name: 'Бурение скв. 5ГС (горизонт)', cost: 200, round: 2, years: [6, 7, 8], dependency: null },
  { id: 'drilling_6gs', name: 'Бурение скв. 6ГС с МГРП', cost: 200, round: 2, years: [6, 7, 8], dependency: null },
  { id: 'drilling_7mzs', name: 'Бурение скв. 7МЗС (многозабойная)', cost: 200, round: 2, years: [6, 7, 8], dependency: null },
  { id: 'testing', name: 'Тестирование закачки и ППД', cost: 200, round: 2, years: [6, 7, 8], dependency: null },
  { id: 'mun', name: 'Тестирование МУН', cost: 200, round: 2, years: [6, 7, 8], dependency: null },
  { id: 'depression', name: 'Бурение на депрессии', cost: 100, round: 3, years: [9, 10], dependency: null },
  { id: 'bsko', name: 'БСКО с отклонителями', cost: 100, round: 3, years: [9, 10], dependency: null },
  { id: 'ppd', name: 'Перевод в ППД', cost: 100, round: 3, years: [9, 10], dependency: null },
  { id: '3bs', name: 'ЗБС', cost: 100, round: 3, years: [9, 10], dependency: null }
];

// Дефолтная конфигурация видов работ (используется, если у сессии нет своей).
// Глубокая копия, чтобы редактирование в админке не мутировало исходные данные.
export const DEFAULT_RESEARCH_WORKS = RESEARCH_WORKS;

// Приводит конфиг НИР из админки/сессии к безопасному виду:
// — гарантирует наличие id/name/cost и числовых successRates по всем мобилизациям.
export const normalizeResearchConfig = (config) => {
  const source = Array.isArray(config) && config.length > 0 ? config : DEFAULT_RESEARCH_WORKS;
  const mobIds = MOBILIZATION_WORKS.map(m => m.id);
  return source.map((w, i) => {
    const rates = {};
    mobIds.forEach(id => {
      const v = Number(w?.successRates?.[id]);
      rates[id] = Number.isFinite(v) ? v : 0;
    });
    return {
      id: w?.id || `rw_custom_${i + 1}`,
      name: w?.name ?? '',
      cost: Number.isFinite(Number(w?.cost)) ? Number(w.cost) : 0,
      successRates: rates,
    };
  });
};

export const RESEARCH_ROUNDS = [
  { id: 1, name: 'Раунд 1: ГРР', years: [1, 2, 3, 4, 5], description: 'Геологоразведочные работы (1-5 год)' },
  { id: 2, name: 'Раунд 2: Бурение', years: [6, 7, 8], description: 'Опытно-промышленная разработка (6-8 год)' },
  { id: 3, name: 'Раунд 3: Добыча', years: [9, 10], description: 'Промышленная добыча (9-10 год)' }
];

export const prepareResearchDataForAPI = (teamId, luId, purchasedWorks, mobilizedWorks) => {
  return {
    teamId,
    luId,
    purchasedWorks: purchasedWorks.map(work => ({
      workId: work.id,
      cost: work.cost,
      purchasedAt: new Date().toISOString()
    })),
    mobilizedWorks: mobilizedWorks.map(work => ({
      workId: work.id,
      mobilizationCost: work.cost,
      mobilizedAt: new Date().toISOString()
    })),
    totalSpent: [
      ...purchasedWorks.map(w => w.cost),
      ...mobilizedWorks.map(w => w.cost)
    ].reduce((sum, cost) => sum + cost, 0),
    successRates: calculateSuccessRates(purchasedWorks, mobilizedWorks)
  };
};

export const calculateSuccessRates = (purchasedWorks, mobilizationWorks) => {
  const rates = {};

  mobilizationWorks.forEach(mobWork => {
    let totalRate = 0;

    purchasedWorks.forEach(work => {
      const rate = work.successRates[mobWork.id] || 0;
      totalRate += rate;
    });

    rates[mobWork.id] = Math.min(totalRate, 95);
  });

  return rates;
};
