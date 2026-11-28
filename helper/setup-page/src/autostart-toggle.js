// helper/setup-page/src/autostart-toggle.js
// "Start the helper when I log in".
export function createAutostartToggle(doc, {setAutostart}) {
  const element = doc.createElement('div');
  element.className = 'auth-form helper-autostart';
  const label = doc.createElement('label');
  label.className = 'auth-field helper-toggle';
  const box = doc.createElement('input');
  box.type = 'checkbox';
  label.append(box, ' Start the helper when I log in');
  const hint = doc.createElement('p');
  hint.className = 'auth-context';
  const status = doc.createElement('p');
  status.className = 'auth-message';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  let busy = false;

  box.addEventListener('change', async () => {
    const wanted = box.checked;
    busy = true; box.disabled = true;
    try {
      const result = await setAutostart(wanted);
      status.textContent = String(result?.message ?? '');
      if (!result?.ok) box.checked = !wanted;
    } catch (error) {
      status.textContent = error.message;
      box.checked = !wanted;
    } finally {
      busy = false; box.disabled = false;
    }
  });

  element.append(label, hint, status);
  return {
    element,
    update(autostart, botState) {
      const on = !!autostart?.on;
      const needsBot = botState === 'not-set-up' || botState === 'missing-dependency';
      if (!busy) { box.checked = on; box.disabled = needsBot && !on; }
      const notes = [];
      if (needsBot && !on) notes.push('Sign the bot in first.');
      if (autostart?.untested) notes.push('Linux support is untested.');
      if (on && autostart?.protectedFolder) notes.push(`The helper is inside ${String(autostart.protectedFolder)}. macOS may block it from starting at login; move it to ~/.captains-helper.`);
      hint.textContent = notes.join(' ');
      hint.hidden = notes.length === 0;
    },
  };
}
