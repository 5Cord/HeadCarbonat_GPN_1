const REPLAY_EVENT = 'game:replay-instruction';

export const replayInstruction = (screen) => {
  window.dispatchEvent(new CustomEvent(REPLAY_EVENT, { detail: { screen } }));
};

export const listenForInstructionReplay = (screen, onReplay) => {
  const listener = (event) => {
    if (event.detail?.screen === screen) onReplay();
  };
  window.addEventListener(REPLAY_EVENT, listener);
  return () => window.removeEventListener(REPLAY_EVENT, listener);
};
