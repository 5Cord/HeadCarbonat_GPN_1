import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_WORK_BLOCKS, areFieldWorkCardsComplete } from '../src/FieldWork/Fieldworkdata.js';

test('one confirmed MUN card does not finish all MUN field work', () => {
  const blocks = FIELD_WORK_BLOCKS.filter(block => block.mobWorkId === 'mun');
  const cards = blocks.flatMap(block => block.cards);
  assert.equal(cards.length, 3);
  assert.equal(areFieldWorkCardsComplete({ [cards[0].cardId]: 1 }, blocks), false);
  assert.equal(areFieldWorkCardsComplete(Object.fromEntries(cards.map(card => [card.cardId, 2])), blocks), true);
  assert.equal(areFieldWorkCardsComplete({}, []), false);
});
