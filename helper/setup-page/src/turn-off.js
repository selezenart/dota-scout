// helper/setup-page/src/turn-off.js
// "Turn off helper": stops the helper on this computer. Easy to undo, so no confirmation.
export function createTurnOffButton(doc, {turnOff}) {
  const element = doc.createElement('div');
  element.className = 'auth-form helper-turn-off';
  const hint = doc.createElement('p');
  hint.className = 'auth-context';
  hint.textContent = 'Stops the helper on this computer. The board can’t detect live lineups until it runs again.';
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = 'Turn off helper';
  button.addEventListener('click', async () => {
    button.disabled = true;
    if (!(await turnOff())) button.disabled = false; // failed: the helper is still running
  });
  element.append(hint, button);
  return {element};
}
