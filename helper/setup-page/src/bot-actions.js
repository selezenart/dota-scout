// helper/setup-page/src/bot-actions.js
// Check now and Sign out for the bot account, and the bot's name with its sign-in state.
import {botSummary} from './format.js';
const NO_CHECK = new Set(['not-set-up', 'missing-dependency']);

// The bot's name in plain text, then one quiet line: a problem if there is one, else when the sign-in runs out.
export function renderBotSummary(slot, bot, now = Date.now()) {
  const doc = slot.ownerDocument;
  if (!bot || bot.state === 'not-set-up') { slot.replaceChildren(); return; }
  const summary = botSummary(bot, now);
  const nodes = [];
  if (bot.accountName) {
    const name = doc.createElement('p');
    name.className = 'helper-bot-name';
    name.textContent = String(bot.accountName);
    nodes.push(name);
  }
  const problem = summary.tone === 'bad' || summary.tone === 'warn';
  const line = problem ? [summary.text, summary.detail].filter(Boolean).join('. ') : summary.detail;
  if (line) {
    const small = doc.createElement('p');
    small.className = 'helper-bot-detail';
    small.dataset.tone = summary.tone;
    small.textContent = line;
    nodes.push(small);
  }
  slot.replaceChildren(...nodes);
}

export function createBotActions(doc, {checkNow, signOut}) {
  const element = doc.createElement('div');
  element.className = 'auth-actions helper-bot-actions';
  const make = (text, cls) => { const b = doc.createElement('button'); b.type = 'button'; b.textContent = text; if (cls) b.className = cls; return b; };
  const check = make('Check now');
  const out = make('Sign out bot');
  const confirm = doc.createElement('p');
  confirm.textContent = 'Sign out the bot on this computer?';
  const yes = make('Yes, sign out', 'primary');
  const cancel = make('Cancel');
  const status = doc.createElement('p');
  status.className = 'auth-message';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  let state = 'not-set-up', running = false, confirming = false;

  const refresh = () => {
    check.disabled = running || NO_CHECK.has(state);
    confirm.hidden = yes.hidden = cancel.hidden = !confirming;
    out.hidden = confirming || state === 'not-set-up';
  };

  check.addEventListener('click', async () => {
    running = true; refresh();
    status.textContent = 'Checking…';
    try {
      const result = await checkNow();
      status.textContent = result?.ok ? 'Sign-in works.' : `Check failed: ${String(result?.reason ?? 'unknown')}`;
    } catch (error) {
      status.textContent = `Check failed: ${error.message}`;
    } finally {
      running = false; refresh();
    }
  });
  out.addEventListener('click', () => { confirming = true; refresh(); yes.focus(); });
  cancel.addEventListener('click', () => { confirming = false; refresh(); out.focus(); });
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    try {
      await signOut();
      status.textContent = "Signed out. To cancel the saved sign-in everywhere: in the bot account's Steam app, Steam Guard → Deauthorize all other devices.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      yes.disabled = false;
      confirming = false;
      refresh();
    }
  });

  element.append(check, out, confirm, yes, cancel, status);
  refresh();
  return {element, update(bot) {
    const next = bot?.state ?? 'not-set-up';
    if (state === 'not-set-up' && next !== 'not-set-up') status.textContent = ''; // a new sign-in: the sign-out note is done
    state = next;
    refresh();
  }};
}
