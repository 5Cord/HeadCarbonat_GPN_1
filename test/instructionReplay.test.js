import test from 'node:test';
import assert from 'node:assert/strict';
import { listenForInstructionReplay, replayInstruction } from '../src/instructionReplay.js';

test('replay reaches only the instruction mounted for the current screen', () => {
  const previousWindow = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    let mapStarts = 0;
    let eventStarts = 0;
    const stopMap = listenForInstructionReplay('region_map', () => { mapStarts += 1; });
    const stopEvents = listenForInstructionReplay('events', () => { eventStarts += 1; });

    replayInstruction('events');
    assert.equal(eventStarts, 1);
    assert.equal(mapStarts, 0);

    stopEvents();
    replayInstruction('events');
    assert.equal(eventStarts, 1);
    stopMap();
  } finally {
    globalThis.window = previousWindow;
  }
});
