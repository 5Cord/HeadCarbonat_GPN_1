// Draw the dashboard series at a fixed, readable size for Excel. Capturing the
// responsive SVG from the page makes its labels too small in a workbook.
const WIDTH = 1050;
const SCALE = 2;
const INK = '#1e293b';
const MUTED = '#64748b';
const GRID = '#e2e8f0';
const TEAM_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#be185d', '#65a30d'];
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

function axis(ctx, min, max, top, bottom, left = 230, right = 995, unit = '') {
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
    ctx.fillText(`${fmt(min + span * tick / 5)}${unit}`, x, bottom + 22);
  }
  ctx.textAlign = 'left';
  return number => left + (value(number) - min) / span * (right - left);
}

function teamLabel(ctx, name, y) {
  ctx.fillStyle = INK;
  ctx.font = 'bold 15px Arial, sans-serif';
  fittedText(ctx, name, 34, y, 180);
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
    ['Старт', () => 0], ['1–5 годы', team => team.phasePoints?.grr],
    ['6–8 годы', team => team.phasePoints?.development],
    ['9–10 годы', team => team.phasePoints?.management],
    ['Итог', team => team.phasePoints?.final ?? team.totalPoints],
  ];
  const height = 490 + Math.ceil(teams.length / 3) * 28;
  const { canvas, ctx } = createCanvas(title, 'Накопленные очки после каждой фазы · выше = лучше', height);
  const left = 100;
  const right = 970;
  const top = 116;
  const bottom = 414;
  const max = ceilAxis(Math.max(...teams.flatMap(team => phases.map(([, get]) => value(get(team))))));
  for (let tick = 0; tick <= 5; tick++) {
    const y = bottom - (bottom - top) * tick / 5;
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = '13px Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(fmt(max * tick / 5), left - 12, y + 4);
  }
  phases.forEach(([label], index) => {
    ctx.fillStyle = MUTED;
    ctx.font = '14px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, left + index * (right - left) / 4, bottom + 25);
  });
  ctx.textAlign = 'left';
  teams.forEach((team, index) => {
    const color = TEAM_COLORS[index % TEAM_COLORS.length];
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    phases.forEach(([, get], phaseIndex) => {
      const x = left + phaseIndex * (right - left) / 4;
      const y = bottom - value(get(team)) / max * (bottom - top);
      if (phaseIndex === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    phases.forEach(([, get], phaseIndex) => {
      const x = left + phaseIndex * (right - left) / 4;
      const y = bottom - value(get(team)) / max * (bottom - top);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    });
  });
  legend(ctx, teams.map((team, index) => ({ label: team.teamName, color: TEAM_COLORS[index % TEAM_COLORS.length] })), 468);
  return finish('rating-phases', title, canvas);
}

function drawBudget(teams) {
  const title = 'Бюджет команд';
  const height = Math.max(510, 160 + teams.length * 38);
  const { canvas, ctx } = createCanvas(title, 'Доля текущего бюджета команды от общей суммы', height);
  const total = teams.reduce((sum, team) => sum + Math.max(value(team.finalBudget), 0), 0);
  const centerX = 275;
  const centerY = 305;
  const radius = 175;
  if (total > 0) {
    let start = -Math.PI / 2;
    teams.forEach((team, index) => {
      const amount = Math.max(value(team.finalBudget), 0);
      const end = start + amount / total * Math.PI * 2;
      ctx.fillStyle = TEAM_COLORS[index % TEAM_COLORS.length];
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, radius, start, end);
      ctx.closePath();
      ctx.fill();
      start = end;
    });
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(centerX, centerY, 74, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${fmt(total)} млн`, centerX, centerY + 5);
    ctx.textAlign = 'left';
  } else {
    ctx.fillStyle = MUTED;
    ctx.font = '17px Arial, sans-serif';
    ctx.fillText('Нет данных о бюджете', 120, centerY);
  }
  teams.forEach((team, index) => {
    const y = 132 + index * 38;
    ctx.fillStyle = TEAM_COLORS[index % TEAM_COLORS.length];
    ctx.fillRect(520, y - 11, 14, 14);
    ctx.fillStyle = INK;
    ctx.font = 'bold 15px Arial, sans-serif';
    fittedText(ctx, team.teamName, 545, y, 230);
    ctx.fillStyle = MUTED;
    ctx.font = '14px Arial, sans-serif';
    const percentage = total > 0 ? value(team.finalBudget) / total * 100 : 0;
    ctx.fillText(`${fmt(team.finalBudget)} млн · ${fmt(percentage)}%`, 780, y);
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
  const totals = teams.map(team => SPEND_CATS.reduce((sum, cat) => sum + value(team.spentByType?.[cat.key]), 0));
  const max = ceilAxis(Math.max(...totals));
  const scale = axis(ctx, 0, max, top, bottom);
  teams.forEach((team, index) => {
    const y = top + index * rowHeight + 20;
    teamLabel(ctx, team.teamName, y + 10);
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
      ctx.fillStyle = INK;
      ctx.font = '12px Arial, sans-serif';
      const labelX = amount >= 0 ? Math.min(end + 5, WIDTH - 70) : Math.max(end - 50, 230);
      ctx.fillText(fmt(amount), labelX, y + 1 + seriesIndex * 20);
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
  const scale = axis(ctx, 0, 100, top, bottom, 230, 930, '%');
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
      ctx.fillText(`${correct}/${answered} · ${fmt(accuracy)}%`, 940, y + 17);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(scale(0), y - 3, scale(100) - scale(0), 29);
      ctx.fillStyle = MUTED;
      ctx.font = '14px Arial, sans-serif';
      ctx.fillText('нет ответов', 940, y + 17);
    }
  });
  return finish('answer-accuracy', title, canvas);
}

export async function renderDashboardCharts(report) {
  const teams = report?.teams || [];
  if (!teams.length) return [];
  return Promise.all([
    drawRating(teams), drawBudget(teams), drawSpending(teams),
    drawExtraCosts(teams), drawAccuracy(teams),
  ]);
}
