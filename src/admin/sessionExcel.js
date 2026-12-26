const MONEY_FORMAT = '#,##0.00';
const PERCENT_FORMAT = '0.0%';
const DATE_FORMAT = 'dd.mm.yyyy hh:mm';

const SPEND_LABELS = {
  lu_card: 'Карточки участков',
  auction: 'Аукцион',
  research: 'Исследования',
  fieldwork: 'Полевые работы',
  events: 'События',
  pipeline: 'Нефтепровод',
  other: 'Прочее',
};

const STATUS_LABELS = { waiting: 'Ожидает начала', active: 'Идёт', finished: 'Завершена' };
const BLUE = '#1E3A5F';
const LIGHT = '#EFF6FF';

const number = value => {
  if (value == null || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};

const money = value => {
  const valueNumber = number(value);
  return valueNumber == null ? null : { value: valueNumber, format: Number.isInteger(valueNumber) ? '#,##0' : MONEY_FORMAT };
};

const percent = value => {
  const valueNumber = number(value);
  return valueNumber == null ? null : { value: valueNumber / 100, format: PERCENT_FORMAT };
};

const date = value => {
  if (value == null || value === '') return null;
  const numeric = Number(value);
  const parsed = Number.isFinite(numeric)
    ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
    : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : { value: parsed, format: DATE_FORMAT };
};

const memberName = member => typeof member === 'string'
  ? member : (member?.name || member?.fullName || '');

const membersOf = team => Array.isArray(team.members) ? team.members : [];

const cell = (input, index) => {
  if (input == null) return null;
  const value = typeof input === 'object' && !(input instanceof Date) && 'value' in input
    ? input : { value: input };
  return { backgroundColor: index % 2 ? LIGHT : '#FFFFFF', wrap: true, alignVertical: 'center',
    ...(typeof value.value === 'string' ? { type: String, format: '@' } : {}), ...value };
};

const header = value => ({ value, fontWeight: 'bold', textColor: '#FFFFFF',
  backgroundColor: BLUE, wrap: true, height: 44, alignVertical: 'center' });

const tableData = (headings, rows, widths) => [
  headings.map(header),
  ...rows.map((row, index) => {
    const lines = Math.max(1, ...row.map((v, i) => typeof v === 'string'
      ? v.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(part.length / (widths[i] * 0.75))), 0)
      : 1));
    const height = Math.min(405, 10 + 16 * lines);
    return row.map(value => value == null ? null : { ...cell(value, index), height });
  }),
];

const sheet = (name, headings, rows, widths, stickyColumnsCount = 1) => ({
  sheet: name,
  data: tableData(headings, rows, widths),
  columns: widths.map(width => ({ width })),
  stickyRowsCount: 1, stickyColumnsCount,
  showGridLines: false,
});

function graphics(charts) {
  const data = [];
  const images = [];
  const rowPoints = 18;
  for (const chart of charts) {
    images.push({
      content: chart.content, contentType: 'image/png', title: chart.title,
      width: chart.width, height: chart.height, dpi: 96,
      anchor: { row: data.length + 1, column: 1 },
    });
    // Excel stores row heights in points, drawing sizes in pixels at the specified DPI.
    const rows = Math.ceil(chart.height * 72 / 96 / rowPoints);
    for (let i = 0; i < rows; i++) data.push([{ value: ' ', height: rowPoints }]);
    data.push([{ value: ' ', height: rowPoints, backgroundColor: LIGHT }]);
  }
  return { sheet: 'Графики', data, images, columns: [{ width: 160 }], showGridLines: false };
}

export function sortedTeams(teams) {
  return [...teams].sort((a, b) =>
    (number(b.totalPoints) ?? 0) - (number(a.totalPoints) ?? 0)
    || (number(b.finalBudget) ?? 0) - (number(a.finalBudget) ?? 0)
    || String(a.teamName).localeCompare(String(b.teamName), 'ru'));
}

const stages = [
  ['grr', 'ГРР', '1–5', 'тыс. т', 'stage1_5', 'grr'],
  ['stage2', 'Проектирование', '6–8', 'т', 'stage6_8', 'development'],
  ['stage3', 'Управление', '9–10', 'т', 'stage9_10', 'management'],
];

export function buildSessionExcelSheets(report, session, generatedAt = new Date(), { topics, chartImages = [] } = {}) {
  if (!report || !Array.isArray(report.teams) || !report.sessionId) {
    throw new Error('Не удалось получить данные выбранной сессии');
  }
  if (session?.id && session.id !== report.sessionId) {
    throw new Error('Данные отчёта не соответствуют выбранной сессии');
  }

  const teams = sortedTeams(report.teams);
  const ranks = new Map();
  teams.forEach((team, index) => {
    const previous = teams[index - 1];
    ranks.set(team.teamId, previous && number(team.totalPoints) === number(previous.totalPoints)
      ? ranks.get(previous.teamId) : index + 1);
  });

  const summary = sheet('Сводка', [
    'Место', 'Команда', 'Очки', 'ГРР (1–5)\nЗапасы, тыс. т', 'Проектирование (6–8)\nДобыча, т',
    'Управление (9–10)\nДобыча, т', 'Доп. затраты, млн ₽', 'Точность ответов',
  ], teams.map(team => [
    ranks.get(team.teamId), team.teamName, { value: number(team.totalPoints) ?? 0, fontWeight: 'bold', textColor: BLUE },
    ...stages.map(([key]) => money(team.metrics?.[key]?.value)),
    money(team.metrics?.extraCosts?.value), percent(team.metrics?.answerAccuracy?.value),
  ]), [10, 36, 11, 19, 24, 21, 17, 15], 2);
  const code = report.sessionCode || session?.code || report.sessionId;
  const status = STATUS_LABELS[session?.status] || session?.status || '—';
  const playerCount = teams.reduce((sum, team) => sum + membersOf(team).length, 0);
  summary.data.unshift(
    [{ ...header('Сессия ' + code + '   •   ' + status), fontSize: 15, columnSpan: 2 }, null,
      { ...header('Команд — ' + teams.length + '     Участников — ' + playerCount + (date(session?.created_at) ? '\nДата создания сессии — ' + date(session.created_at).value.toLocaleString('ru-RU') : '')), wrap: true, columnSpan: 3 }, null, null,
      header('Выгружено'), { ...header(generatedAt), columnSpan: 2, format: DATE_FORMAT }, null],
  );
  summary.stickyRowsCount = 2;

  const participants = teams.flatMap(team => membersOf(team).map((member, index) => [
    team.teamName, index + 1, memberName(member), typeof member === 'string' ? '' : member.role || '',
  ]));

  const rating = teams.map(team => [
    ranks.get(team.teamId), team.teamName,
    ...['grr', 'stage2', 'stage3', 'extraCosts', 'answerAccuracy'].map(key => number(team.ranking?.[key]?.points)),
    number(team.totalPoints) ?? 0,
  ]);

  const stageCriteria = teams.flatMap(team => stages.map(([key, title, years, unit, cost, phase]) => [
    team.teamName, title, years, money(team.metrics?.[key]?.value), unit,
    money(team.stageCosts?.[cost]), team.ranking?.[key]?.rank, team.ranking?.[key]?.points,
    team.phasePoints?.[phase],
  ]));

  const extraCosts = teams.map(team => {
    const metric = team.metrics?.extraCosts || {};
    const breakdown = metric.breakdown || {};
    return [team.teamName, money(breakdown.pipeline), money(breakdown.information), money(breakdown.auctions),
      money(breakdown.riskPenalties), money(breakdown.randomPenalties), money(metric.expenses),
      money(breakdown.riskBonuses), money(breakdown.randomBonuses), money(metric.bonuses),
      money(metric.value), team.ranking?.extraCosts?.rank ?? null, team.ranking?.extraCosts?.points ?? 0];
  });

  const answerAccuracy = teams.map(team => {
    const metric = team.metrics?.answerAccuracy || {};
    const answered = number(metric.answered) ?? 0;
    const correct = number(metric.correct) ?? 0;
    return [team.teamName, correct, answered - correct, answered, percent(metric.value),
      team.ranking?.answerAccuracy?.rank ?? null, team.ranking?.answerAccuracy?.points ?? 0];
  });

  const topicsById = new Map((topics?.teams || []).map(team => [team.teamId, team.topics]));
  const topicRows = teams.flatMap(team =>
    Object.entries(topicsById.get(team.teamId) || {}).sort(([a], [b]) => a.localeCompare(b, 'ru')).map(([topic, counts]) => {
      const correct = number(counts?.correct) ?? 0;
      const wrong = number(counts?.wrong) ?? 0;
      const answered = correct + wrong;
      return [team.teamName, topic, correct, wrong, answered,
        percent(answered ? 100 * correct / answered : null)];
    }));

  const budgetTotal = teams.reduce((sum, team) => sum + Math.max(number(team.finalBudget) ?? 0, 0), 0);
  const finances = teams.map(team => [
    team.teamName, money(team.initialBudget), money(team.totalIncome), money(team.budgetSpent),
    money(team.finalBudget), percent(budgetTotal ? 100 * Math.max(number(team.finalBudget) ?? 0, 0) / budgetTotal : null),
    money(team.totalROI), team.cellsCount ?? team.cells?.length ?? 0, membersOf(team).length,
  ]);
  const categories = Object.keys(SPEND_LABELS);
  const expenses = teams.map(team => [team.teamName,
    ...categories.map(key => money(team.spentByType?.[key])), money(team.budgetSpent)]);

  const plots = teams.flatMap(team => [...(team.cells || [])].sort((a, b) =>
    String(a.cellRef).localeCompare(String(b.cellRef), 'ru', { numeric: true })).map(plot => [
    team.teamName, plot.cellRef, money(plot.auctionPrice),
  ]));

  const work = teams.flatMap(team => [
    ...(team.researchByYear || []).map(item => [
      team.teamName, item.year, item.luId, 'Исследования',
      item.skipped ? 'Пропущено' : item.columnId ? 'Выбрана работа' : 'Без выбора',
      money(item.totalSpent), null,
    ]),
    ...(team.fieldworkByYear || []).map(item => [
      team.teamName, item.year, item.luId, 'Полевые работы', 'Записаны',
      money(item.totalCost), number(item.qualityScore),
    ]),
  ].sort((a, b) => (number(a[1]) ?? 0) - (number(b[1]) ?? 0)
    || String(a[2]).localeCompare(String(b[2]), 'ru', { numeric: true })));

  const operations = teams.flatMap(team => (team.transactions || []).map(item => [
    date(item.createdAt), team.teamName,
    SPEND_LABELS[item.type] || item.type || 'Прочее', item.description || '',
    number(item.amount) < 0 ? money(-Number(item.amount)) : null,
    number(item.amount) > 0 ? money(item.amount) : null,
  ]).sort((a, b) => (a[0]?.value?.getTime() ?? 0) - (b[0]?.value?.getTime() ?? 0)));

  return [
    summary,
    sheet('Очки', [
      'Место', 'Команда', 'ГРР', 'Проектирование', 'Управление', 'Доп. затраты', 'Ответы', 'Всего очков',
    ], rating, [10, 36, 12, 21, 18, 17, 14, 16], 2),
    sheet('Финансы', [
      'Команда', 'Бюджет на старте, млн ₽', 'Доходы, млн ₽', 'Расходы, млн ₽', 'Остаток, млн ₽',
      'Доля в остатках', 'ROI', 'Участков', 'Участников',
    ], finances, [36, 19, 16, 16, 17, 16, 14, 12, 15]),
    ...(chartImages.length ? [graphics(chartImages)] : []),
    sheet('Этапы 1–3', [
      'Команда', 'Этап', 'Годы', 'Результат', 'Ед. изм.', 'Полевые работы, млн ₽', 'Место', 'Очки', 'Очки накопительно',
    ], stageCriteria, [36, 22, 10, 18, 12, 21, 10, 10, 19]),
    sheet('К4 — затраты, млн ₽', [
      'Команда', 'Нефтепровод', 'Информация', 'Аукционы', 'Штрафы Риск',
      'Штрафы Случайность', 'Всего затраты', 'Бонусы Риск', 'Бонусы Случайность',
      'Всего бонусы', 'Итог: затраты − бонусы', 'Место', 'Очки',
    ], extraCosts, [36, 17, 16, 14, 14, 18, 15, 14, 18, 15, 18, 10, 10]),
    sheet('К5 — ответы', [
      'Команда', 'Верно', 'Неверно', 'Отвечено', 'Точность, %', 'Место', 'Очки',
    ], answerAccuracy, [36, 14, 14, 14, 18, 12, 12]),
    ...(topicRows.length ? [sheet('Тематики', [
      'Команда', 'Тематика', 'Верно', 'Неверно', 'Отвечено', 'Точность, %',
    ], topicRows, [36, 42, 14, 14, 14, 18])] : []),
    sheet('Расходы, млн ₽', ['Команда', ...categories.map(key => SPEND_LABELS[key]), 'Итого'],
      expenses, [36, 20, 15, 18, 18, 15, 18, 14, 17]),
    sheet('Участки', ['Команда', 'Участок', 'Цена аукциона, млн ₽'], plots, [36, 14, 25]),
    sheet('Работы по годам', [
      'Команда', 'Год', 'Участок', 'Этап', 'Статус', 'Расходы, млн ₽', 'Качество',
    ], work, [36, 9, 14, 21, 20, 21, 13]),
    sheet('Денежные операции', [
      'Дата', 'Команда', 'Категория', 'Описание', 'Расход, млн ₽', 'Доход, млн ₽',
    ], operations, [22, 36, 22, 50, 18, 18], 2),
    sheet('Участники', ['Команда', '№', 'Участник', 'Роль'], participants, [36, 8, 34, 28]),
  ];
}

export async function downloadSessionExcel(report, session, { chartImages = [], topics } = {}) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const sheets = buildSessionExcelSheets(report, session, new Date(), { topics, chartImages });
  const code = String(report.sessionCode || session?.code || report.sessionId)
    .replace(/[^\p{L}\p{N}_-]/gu, '_');
  const stamp = new Date().toISOString().slice(0, 10);
  await writeExcelFile(sheets, { fontFamily: 'Arial', fontSize: 10 })
    .toFile(`Сессия_${code}_${stamp}.xlsx`);
}
