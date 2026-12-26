import { sortedTeams } from './sessionExcel.js';

// Draw the dashboard series at a fixed, readable size for Excel. Capturing the
// responsive SVG from the page makes its labels too small in a workbook.
const WIDTH = 1050;
const SCALE = 2;
const INK = '#1e293b';
const MUTED = '#64748b';
const GRID = '#e2e8f0';
const SPEND_CATS = [
  { key: 'auction', label: 'Аукционы', color: '#f59e0b' },
  { key: 'lu_card', label: 'Карточки ЛУ', color: '#6366f1' },
  { key: 'research', label: 'НИР', color: '#8b5cf6' },
  { key: 'fieldwork', label: 'Полевые работы', color: '#0ea5e9' },
  { key: 'events', label: 'События', color: '#ec4899' },
  { key: 'pipeline', label: 'Нефтепровод', color: '#92400e' },
  { key: 'other', label: 'Прочее', color: '#94a3b8' },
];

const value = input => Number.isFinite(Number(input)) ? Number(input) : 0;
const fmt = input => value(input).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const ceilAxis = input => {
  const maximum = Math.max(value(input), 1);
  const magnitude = 10 ** Math.floor(Math.log10(maximum));
  const step = [1, 2, 5, 10].find(candidate => candidate * magnitude >= maximum / 5) * magnitude;
  return Math.ceil(maximum / step) * step;
};

function fittedText(ctx, label, x, y, maxWidth) {
  let text = String(label ?? '');
  if (ctx.measureText(text).width > maxWidth) {
    while (text.length && ctx.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1);
    text += '…';
  }
  ctx.fillText(text, x, y);
}

function createCanvas(title, hint, height) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не смог подготовить графики для Excel.');
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = INK;
  ctx.font = 'bold 23px Arial, sans-serif';
  ctx.fillText(title, 34, 39);
  ctx.fillStyle = MUTED;
  ctx.font = '15px Arial, sans-serif';
  ctx.fillText(hint, 34, 65, WIDTH - 68);
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(34, 83);
  ctx.lineTo(WIDTH - 34, 83);
  ctx.stroke();
  return { canvas, ctx };
}

function legend(ctx, items, y, columns = 3) {
  const cellWidth = (WIDTH - 70) / columns;
  items.forEach((item, index) => {
    const x = 35 + (index % columns) * cellWidth;
    const rowY = y + Math.floor(index / columns) * 28;
    ctx.fillStyle = item.color;
    ctx.fillRect(x, rowY - 11, 12, 12);
    ctx.fillStyle = INK;
    ctx.font = '14px Arial, sans-serif';
    fittedText(ctx, item.label, x + 20, rowY, cellWidth - 26);
  });
}

function axis(ctx, min, max, top, bottom, left = 306, right = 845, unit = '') {
  const span = max - min || 1;
  for (let tick = 0; tick <= 5; tick++) {
    const x = left + (right - left) * tick / 5;
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = '13px Arial, sans-serif';
    ctx.textAlign = tick === 0 ? 'left' : tick === 5 ? 'right' : 'center';
    ctx.fillText(`${fmt(min + span * tick / 5)}${unit}`, x, bottom + 22, (right - left) / 6);
  }
  ctx.textAlign = 'left';
  return number => left + (value(number) - min) / span * (right - left);
}

function teamLabel(ctx, name, y) {
  ctx.fillStyle = INK;
  ctx.font = 'bold 15px Arial, sans-serif';
  const text = String(name ?? '');
  let split = text.length;
  while (split > 1 && ctx.measureText(text.slice(0, split)).width > 250) split--;
  if (split === text.length) return fittedText(ctx, text, 34, y, 250);
  const space = text.lastIndexOf(' ', split);
  if (space > split / 2) split = space;
  fittedText(ctx, text.slice(0, split), 34, y - 9, 250);
  fittedText(ctx, text.slice(split).trim(), 34, y + 9, 250);
}

function amountLabel(ctx, label, y) {
  ctx.fillStyle = INK;
  ctx.font = 'bold 14px Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(label, WIDTH - 34, y, 160);
  ctx.textAlign = 'left';
}

function blobFromCanvas(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Не удалось создать изображение графика.')),
    'image/png'
  ));
}

async function finish(key, title, canvas) {
  return { key, title, width: WIDTH, height: canvas.height / SCALE, content: await blobFromCanvas(canvas) };
}

function drawRating(teams) {
  const title = 'Рейтинг команд по этапам';
  const phases = [
    { key: 'grr', label: 'ГРР (1–5)', color: '#1e3a5f' },
    { key: 'development', label: 'Проектирование (6–8)', color: '#2563eb' },
    { key: 'management', label: 'Управление (9–10)', color: '#0d9488' },
    { key: 'final', label: 'Затраты и ответы', color: '#e5a331' },
  ];
  const top = 140;
  const bottom = top + teams.length * 56;
  const { canvas, ctx } = createCanvas(title, 'Вклад этапов в итоговую сумму очков. Справа указано общее количество очков.', bottom + 60);
  legend(ctx, phases, 116, 4);
  const scale = axis(ctx, 0, ceilAxis(Math.max(...teams.map(t => value(t.totalPoints)))), top, bottom);
  teams.forEach((team, index) => {
    const y = top + index * 56 + 28;
    teamLabel(ctx, team.teamName, y + 5);
    let start = 0;
    for (const phase of phases) {
      const end = value(phase.key === 'final' ? team.totalPoints : team.phasePoints?.[phase.key]);
      ctx.fillStyle = phase.color;
      ctx.fillRect(scale(start), y - 13, scale(end) - scale(start), 26);
      start = end;
    }
    amountLabel(ctx, fmt(team.totalPoints), y + 5);
  });
  return finish('rating-phases', title, canvas);
}

function drawBudget(teams) {
  const title = 'Остатки бюджета команд';
  const total = teams.reduce((sum, team) => sum + Math.max(value(team.finalBudget), 0), 0);
  const top = 108;
  const bottom = top + teams.length * 56;
  const { canvas, ctx } = createCanvas(title, 'Остаток в млн ₽ и доля команды в сумме положительных остатков', bottom + 60);
  const amounts = teams.map(team => value(team.finalBudget));
  const scale = axis(ctx, Math.min(0, ...amounts), ceilAxis(Math.max(...amounts)), top, bottom);
  teams.forEach((team, index) => {
    const y = top + index * 56 + 28;
    teamLabel(ctx, team.teamName, y + 5);
    const amount = amounts[index];
    ctx.fillStyle = amount < 0 ? '#dc2626' : '#2563eb';
    ctx.fillRect(scale(0), y - 13, scale(amount) - scale(0), 26);
    const share = total ? fmt(100 * Math.max(amount, 0) / total) + '%' : '—';
    amountLabel(ctx, fmt(amount) + '  ·  ' + share, y + 5);
  });
  return finish('budget', title, canvas);
}

function drawSpending(teams) {
  const title = 'Структура расходов';
  const top = 156;
  const rowHeight = 55;
  const bottom = top + teams.length * rowHeight;
  const height = bottom + 60;
  const { canvas, ctx } = createCanvas(title, 'Сколько команды потратили по каждой категории, млн ₽', height);
  legend(ctx, SPEND_CATS, 113, 4);
  const totals = teams.map(team => SPEND_CATS.reduce((sum, cat) => sum + Math.max(value(team.spentByType?.[cat.key]), 0), 0));
  const max = ceilAxis(Math.max(...totals));
  const scale = axis(ctx, 0, max, top, bottom);
  teams.forEach((team, index) => {
    const y = top + index * rowHeight + 20;
    teamLabel(ctx, team.teamName, y + 10);
    amountLabel(ctx, fmt(totals[index]), y + 10);
    let cursor = 0;
    SPEND_CATS.forEach(cat => {
      const amount = Math.max(value(team.spentByType?.[cat.key]), 0);
      ctx.fillStyle = cat.color;
      ctx.fillRect(scale(cursor), y - 4, Math.max(scale(cursor + amount) - scale(cursor), 0), 27);
      cursor += amount;
    });
  });
  return finish('spending', title, canvas);
}

function drawExtraCosts(teams) {
  const title = 'Дополнительные затраты';
  const top = 145;
  const rowHeight = 79;
  const bottom = top + teams.length * rowHeight;
  const height = bottom + 60;
  const { canvas, ctx } = createCanvas(title, 'Итог = затраты − бонусы · меньше = лучше, млн ₽', height);
  const series = [
    { key: 'expenses', label: 'Затраты', color: '#ef4444' },
    { key: 'bonuses', label: 'Бонусы', color: '#22c55e' },
    { key: 'value', label: 'Итог', color: '#2563eb' },
  ];
  legend(ctx, series, 117);
  const numbers = teams.flatMap(team => series.map(item => value(team.metrics?.extraCosts?.[item.key])));
  const min = Math.min(0, ...numbers);
  const max = ceilAxis(Math.max(...numbers));
  const scale = axis(ctx, min, max, top, bottom);
  teams.forEach((team, index) => {
    const y = top + index * rowHeight + 22;
    teamLabel(ctx, team.teamName, y + 15);
    series.forEach((item, seriesIndex) => {
      const amount = value(team.metrics?.extraCosts?.[item.key]);
      const end = scale(amount);
      const zero = scale(0);
      ctx.fillStyle = item.color;
      ctx.fillRect(Math.min(zero, end), y - 11 + seriesIndex * 20, Math.max(Math.abs(end - zero), 1), 15);
      amountLabel(ctx, fmt(amount), y + 1 + seriesIndex * 20);
    });
  });
  return finish('extra-costs', title, canvas);
}

function drawAccuracy(teams) {
  const title = 'Точность ответов';
  const top = 145;
  const rowHeight = 58;
  const bottom = top + teams.length * rowHeight;
  const height = bottom + 60;
  const { canvas, ctx } = createCanvas(title, 'Только вопросы с ответом · пропущенные не учитываются', height);
  legend(ctx, [
    { label: 'Верно', color: '#22c55e' },
    { label: 'Неверно', color: '#ef4444' },
  ], 117);
  const scale = axis(ctx, 0, 100, top, bottom, 306, 845, '%');
  teams.forEach((team, index) => {
    const metric = team.metrics?.answerAccuracy || {};
    const answered = value(metric.answered);
    const correct = value(metric.correct);
    const accuracy = answered ? correct / answered * 100 : 0;
    const y = top + index * rowHeight + 19;
    teamLabel(ctx, team.teamName, y + 11);
    if (answered) {
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(scale(0), y - 3, scale(accuracy) - scale(0), 29);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(scale(accuracy), y - 3, scale(100) - scale(accuracy), 29);
      ctx.fillStyle = INK;
      ctx.font = 'bold 14px Arial, sans-serif';
      amountLabel(ctx, `${correct}/${answered} · ${fmt(accuracy)}%`, y + 17);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(scale(0), y - 3, scale(100) - scale(0), 29);
      ctx.fillStyle = MUTED;
      ctx.font = '14px Arial, sans-serif';
      amountLabel(ctx, 'нет ответов', y + 17);
    }
  });
  return finish('answer-accuracy', title, canvas);
}

export async function renderDashboardCharts(report) {
  const teams = sortedTeams(report?.teams || []);
  if (!teams.length) return [];
  const charts = [];
  for (const draw of [drawRating, drawBudget, drawSpending, drawExtraCosts, drawAccuracy]) {
    charts.push(await draw(teams));
  }
  return charts;
}
