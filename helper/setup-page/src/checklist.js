// helper/setup-page/src/checklist.js
// The status list at the top of the setup page. Text carries the meaning; the dot only repeats it.
import {botSummary, boardSummary, dotaSummary, logSummary, releaseLink} from './format.js';

function item(doc, label, {tone, text, detail}, extra) {
  const li = doc.createElement('li');
  li.className = 'helper-check';
  li.dataset.tone = tone;
  const dot = doc.createElement('span');
  dot.className = 'helper-dot';
  dot.setAttribute('aria-hidden', 'true');
  const body = doc.createElement('span');
  const strong = doc.createElement('strong');
  strong.textContent = label;
  body.append(strong, `: ${text}`);
  if (detail || extra) {
    const small = doc.createElement('small');
    if (detail) small.append(detail);
    if (extra) small.append(detail ? ' ' : '', extra);
    body.append(small);
  }
  li.append(dot, body);
  return li;
}

export function renderChecklist(list, state, now = Date.now()) {
  const doc = list.ownerDocument;
  const update = state?.update;
  let link = null;
  if (update?.version) {
    link = doc.createElement('a');
    link.href = releaseLink(update.url);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Download it';
  }
  const bot = botSummary(state?.bot, now);
  const name = state?.bot?.accountName ? ` (${String(state.bot.accountName)})` : '';
  list.replaceChildren(
    item(doc, 'Helper', {
      tone: update?.version ? 'warn' : 'ok',
      text: `version ${String(state?.version ?? 'unknown')}`,
      detail: update?.version ? `Version ${String(update.version)} is available.` : null,
    }, link),
    item(doc, 'Dota console log', logSummary(state?.consoleLog)),
    item(doc, 'Dota', dotaSummary(state?.dotaRunning)),
    item(doc, 'Bot account', {...bot, text: bot.text + name}),
    item(doc, 'Board', boardSummary(state?.boardSeenAt, now)),
    item(doc, 'Start with computer', state?.autostart?.on ? {tone: 'ok', text: 'On', detail: null} : {tone: 'wait', text: 'Off', detail: null}),
  );
}
