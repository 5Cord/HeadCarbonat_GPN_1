import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_WORK_BLOCKS, LEGACY_5GS_BLOCK, isLegacy5GsSelection, calculateTotalCost, areFieldWorkCardsComplete } from '../src/FieldWork/Fieldworkdata.js';

test('one confirmed MUN card does not finish all MUN field work', () => {
  const blocks = FIELD_WORK_BLOCKS.filter(block => block.mobWorkId === 'mun');
  const cards = blocks.flatMap(block => block.cards);
  assert.equal(cards.length, 3);
  assert.equal(areFieldWorkCardsComplete({ [cards[0].cardId]: 1 }, blocks), false);
  assert.equal(areFieldWorkCardsComplete(Object.fromEntries(cards.map(card => [card.cardId, 2])), blocks), true);
  assert.equal(areFieldWorkCardsComplete({}, []), false);
});

test('5GS uses the three horizontal well cards while completed old MZS choices remain readable', () => {
  const block = FIELD_WORK_BLOCKS.find(item => item.mobWorkId === 'drilling_5gs');
  assert.deepEqual(block.cards.map(card => card.cardTitle), [
    'Длина ГС', 'Исследования', 'Траектория',
  ]);
  assert.equal(block.cards[2].cardDescription, 'Угол ствола между Т1 и Т3');
  assert.deepEqual(block.cards[0].options.map(option => option.param), ['1300 м', '1000 м', '700 м']);
  assert.deepEqual(block.cards[1].options.map(option => option.param), [
    'LWD, микроимиджер, ГДИС', 'LWD, микроимиджер', 'Комплекс LWD',
  ]);
  assert.deepEqual(block.cards[2].options.map(option => option.param), ['90°', '75°', '60°']);
  assert.deepEqual(block.cards.map(card => card.options.map(option => option.cost)), [
    [140, 120, 100], [30, 25, 10], [30, 20, 10],
  ]);
  assert.deepEqual([1, 2, 3].map(rank => calculateTotalCost(
    Object.fromEntries(block.cards.map(card => [card.cardId, rank])), [block])), [200, 165, 120]);
  const oldSelections = Object.fromEntries(LEGACY_5GS_BLOCK.cards.map(card => [card.cardId, 1]));
  assert.equal(isLegacy5GsSelection(oldSelections), true);
  assert.equal(areFieldWorkCardsComplete(oldSelections, [LEGACY_5GS_BLOCK]), true);
  assert.equal(areFieldWorkCardsComplete(oldSelections, [block]), false);
  assert.equal(calculateTotalCost(oldSelections, [LEGACY_5GS_BLOCK]), 350);
});

test('7MZS keeps its previous prices', () => {
  const block = FIELD_WORK_BLOCKS.find(item => item.mobWorkId === 'drilling_7mzs');
  assert.deepEqual(block.cards.map(card => card.options.map(option => option.cost)), [
    [60, 30, 0], [50, 30, 0], [240, 210, 190],
  ]);
});
