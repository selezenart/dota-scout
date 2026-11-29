// helper/setup-page/src/app.js
// Keeps the setup page in step with the helper: one state request at a time, every few seconds.
import {renderChecklist} from './checklist.js';
import {createBotActions, renderBotSummary} from './bot-actions.js';
import {createAutostartToggle} from './autostart-toggle.js';
import {createSignInPanel} from './sign-in-panel.js';

export function startSetupPage(doc, api, {intervalMs = 5000, now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id)} = {}) {
  const $ = id => doc.getElementById(id);
  const message = $('setup-message');
  let inFlight = null, timer = null, stopped = false;

  let again = false;
  const act = (name, body) => api.post(name, body).finally(() => {
    if (inFlight) again = true; // a poll that started before this action finished may be stale
    else void refresh();
  });
  const signIn = createSignInPanel(doc, {
    start: body => act('sign-in', body).then(r => r?.signIn),
    submitCode: code => act('guard-code', {code}).then(r => r?.signIn),
    cancel: () => act('sign-in-cancel').then(r => r?.signIn),
  });
  const botActions = createBotActions(doc, {checkNow: () => act('check'), signOut: () => act('sign-out').then(() => undefined)});
  const autostart = createAutostartToggle(doc, {setAutostart: on => act('autostart', {on})});
  $('sign-in').append(signIn.element);
  $('bot-actions').append(botActions.element);
  $('autostart').append(autostart.element);

  function schedule() {
    if (stopped) return;
    timer = setTimer(() => { timer = null; void refresh(); }, intervalMs);
  }

  function refresh() {
    if (inFlight) return inFlight;
    if (timer) { clearTimer(timer); timer = null; }
    inFlight = load().finally(() => {
      inFlight = null;
      if (again && !stopped) { again = false; void refresh(); }
    });
    return inFlight;
  }

  async function load() {
    let state;
    try {
      state = await api.state();
    } catch (error) {
      if (error?.status === 403) {
        message.textContent = 'The helper restarted. Reload this page.';
        stopped = true;
        return;
      }
      message.textContent = 'Cannot reach the helper. Is it still running?';
      schedule();
      return;
    }
    try {
      message.textContent = '';
      renderChecklist($('checklist'), state, now());
      const botState = state?.bot?.state;
      signIn.update(state?.signIn, botState);
      renderBotSummary($('bot-summary'), state?.bot, now());
      botActions.update(state?.bot);
      autostart.update(state?.autostart, botState);
    } catch {
      message.textContent = 'Something went wrong showing the status. It will retry.';
    }
    schedule();
  }

  void refresh();
  return {refresh, stop() { stopped = true; if (timer) clearTimer(timer); }};
}
