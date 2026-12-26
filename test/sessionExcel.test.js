import test from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import writeExcelFile from 'write-excel-file/node';
import { buildSessionExcelSheets } from '../src/admin/sessionExcel.js';

const report = {
  sessionId: 'session-1', sessionCode: 'ABC123',
  teams: [
    {
      teamId: 'team-1', teamName: 'Команда Север', totalPoints: 18,
      members: [{ name: 'Анна', role: 'Геолог' }, { name: 'Игорь', role: 'Экономист' }],
      initialBudget: 20000, finalBudget: 17000, budgetSpent: 3500, totalIncome: 500,
      cells: [{ cellRef: 'C5', auctionPrice: 350 }], cellsCount: 1,
      totalROI: 120, eventStats: { correctAnswers: 3 },
      metrics: { grr: { value: 100 }, stage2: { value: 70 }, stage3: { value: 50 },
        extraCosts: { value: 850 }, answerAccuracy: { value: 75, correct: 3, answered: 4 } },
      ranking: { grr: { points: 4 }, stage2: { points: 4 }, stage3: { points: 4 },
        extraCosts: { points: 3 }, answerAccuracy: { points: 3 } },
      spentByType: { auction: 350, fieldwork: 3150 },
      researchByYear: [{ luId: 'C5', year: 2, columnId: 'srr_2d', skipped: false }],
      fieldworkByYear: [{ luId: 'C5', year: 2, totalCost: 200, qualityScore: 3 }],
      transactions: [{ type: 'auction', amount: -350, description: 'Участок C5', createdAt: 1763000000 }],
    },
    {
      teamId: 'team-2', teamName: 'Команда Юг', totalPoints: 10,
      members: ['Мария'], initialBudget: 20000, finalBudget: 20000,
      budgetSpent: 0, totalIncome: 0, cells: [], cellsCount: 0,
      metrics: { answerAccuracy: { value: null, correct: 0, answered: 0 } },
      spentByType: {}, researchByYear: [], fieldworkByYear: [], transactions: [],
    },
  ],
};

test('Excel export contains the selected session, members, financial values and a real XLSX', async () => {
  const sheets = buildSessionExcelSheets(report,
    { id: 'session-1', code: 'ABC123', status: 'finished', created_at: 1762900000 });
  assert.deepEqual(sheets.slice(0, 3).map(sheet => sheet.sheet), ['Сводка', 'Очки', 'Финансы']);
  const rows = name => sheets.find(sheet => sheet.sheet === name).data;
  assert.match(rows('Сводка')[0][0].value, /ABC123/);
  assert.match(rows('Сводка')[0][2].value, /Участников — 3/);
  assert.deepEqual(rows('Сводка')[2].map(c => c.value), [1, 'Команда Север', 18, 100, 70, 50, 850, 0.75]);
  assert.equal(rows('Сводка')[2][7].format, '0.0%');
  assert.equal(rows('Сводка')[3][7], null);
  assert.equal(rows('Участники')[1][2].value, 'Анна');
  assert.equal(rows('Участники')[1][3].value, 'Геолог');
  assert.equal(rows('Очки')[1][7].value, 18);
  assert.equal(rows('Финансы')[1][4].value, 17000);
  assert.equal(rows('Расходы, млн ₽')[1][2].value, 350);
  assert.equal(rows('Участки')[1][1].value, 'C5');
  assert.equal(rows('Денежные операции')[1][4].value, 350);

  const buffer = await writeExcelFile(sheets).toBuffer();
  assert.equal(buffer.subarray(0, 2).toString(), 'PK');
  assert.ok(buffer.length > 1000);
});

test('Excel export refuses data from a different session', () => {
  assert.throws(() => buildSessionExcelSheets(report, { id: 'session-2' }),
    /не соответствуют выбранной сессии/);
});

test('Excel export still opens for a session without teams', async () => {
  const sheets = buildSessionExcelSheets({ sessionId: 'empty', sessionCode: 'EMPTY', teams: [] },
    { id: 'empty', status: 'waiting' });
  assert.equal(sheets[0].data.length, 2);
  assert.equal(sheets[1].data.length, 1);
  const buffer = await writeExcelFile(sheets).toBuffer();
  assert.equal(buffer.subarray(0, 2).toString(), 'PK');
});

test('charts are isolated from tables and spaced by actual exported row heights', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const chartImages = [648, 649, 1363, 2501, 620].map((height, i) => ({
    title: 'График ' + i, height, width: 1050, content: png,
  }));
  const sheets = buildSessionExcelSheets(report, null, new Date(), { chartImages });
  assert.deepEqual(sheets.filter(sheet => sheet.images).map(sheet => sheet.sheet), ['Графики']);
  const zip = unzipSync(await writeExcelFile(sheets).toBuffer());
  const xml = path => Buffer.from(zip[path]).toString();
  const drawing = xml('xl/drawings/drawing4.xml');
  const rows = [...xml('xl/worksheets/sheet4.xml').matchAll(/<row\b[^>]*\bht="([\d.]+)"/g)];
  const anchors = [...drawing.matchAll(/<xdr:row>(\d+)<\/xdr:row>.*?<xdr:ext cx="\d+" cy="(\d+)"/gs)];
  assert.equal(anchors.length, 5);
  for (const [i, [, start, height]] of anchors.entries()) {
    const end = Number(anchors[i + 1]?.[1] ?? rows.length);
    const availablePoints = rows.slice(Number(start), end).reduce((sum, row) => sum + Number(row[1]), 0);
    // Drawing units per point (1/72 inch) and per pixel (1/96 inch).
    assert.equal(Number(height), chartImages[i].height * 9525);
    assert.ok(availablePoints * 12700 > Number(height));
  }
});

test('team order follows rating, details follow year and plot, and topic counts stay with the team', () => {
  const [north, south] = report.teams;
  const session = { ...report, teams: [south, { ...north, researchByYear: [
    { year: 3, luId: 'A10' }, { year: 3, luId: 'A2' },
  ] }] };
  const topics = { teams: [south, north].map(team => ({ ...team, topics: { НИР: { correct: 1, wrong: 1 } } })) };
  const sheets = buildSessionExcelSheets(session, null, new Date(), { topics });
  const work = sheets.find(sheet => sheet.sheet === 'Работы по годам');
  assert.deepEqual(work.data.slice(1).map(row => row[2].value), ['C5', 'A2', 'A10']);
  const details = sheets.find(sheet => sheet.sheet === 'Тематики');
  assert.equal(details.data[1][0].value, north.teamName);
  assert.equal(details.data[1][5].value, 0.5);
});
