// Signs the separate bot Steam account in through the helper. The password goes to the helper once
// and the field is emptied straight away; nothing here keeps it.
const WRONG_CODE = 'That code was wrong. Wait 30 seconds before the next one.';
const NEEDS_SIGN_IN = new Set(['not-set-up', 'rejected']);

export function createSignInPanel(doc, {start, submitCode, cancel}) {
  const element = doc.createElement('div');
  element.className = 'helper-sign-in';
  const view = doc.createElement('div');
  const status = doc.createElement('p');
  status.className = 'auth-message';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  element.append(view, status);
  let shownKey = null, wantOther = false, pending = false, last = {signIn: null, botState: null};

  const text = (tag, content, cls) => { const n = doc.createElement(tag); n.textContent = content; if (cls) n.className = cls; return n; };
  const button = (label, cls, onClick) => { const b = text('button', label, cls); b.type = 'button'; b.addEventListener('click', onClick); return b; };
  const field = (label, attrs) => {
    const wrap = doc.createElement('label');
    wrap.className = 'auth-field';
    const input = doc.createElement('input');
    for (const [k, v] of Object.entries(attrs)) input.setAttribute(k, v);
    wrap.append(label, input);
    return {wrap, input};
  };
  const setBusy = busy => { for (const b of view.querySelectorAll('button')) b.disabled = busy; };
  // One action at a time. A returned State moves the panel on at once; an error re-enables the form.
  const run = async (action, onOk) => {
    if (pending) return;
    pending = true;
    setBusy(true);
    status.textContent = '';
    try {
      const result = await action();
      pending = false;
      if (onOk) onOk();
      setBusy(false);
      if (result && typeof result === 'object' && result.step) render(result, last.botState, true);
    } catch (error) {
      pending = false;
      setBusy(false);
      status.textContent = error?.message || String(error);
    }
  };
  const cancelButton = () => button('Cancel', null, () => run(() => cancel()));
  const actions = (...nodes) => { const box = doc.createElement('div'); box.className = 'auth-actions'; box.append(...nodes); return box; };
  const submitButton = label => { const b = text('button', label, 'primary'); b.type = 'submit'; return b; };
  const form = () => { const f = doc.createElement('form'); f.className = 'auth-form'; f.noValidate = true; return f; };

  function accountForm(failedReason) {
    const f = form();
    if (failedReason) f.append(text('p', `Sign-in failed: ${String(failedReason)}`, 'auth-message'));
    const name = field('Bot account name', {autocomplete: 'username', name: 'account', spellcheck: 'false'});
    const password = field('Bot account password', {type: 'password', autocomplete: 'current-password', name: 'password'});
    f.append(
      text('p', 'Use a separate Steam account, never your main one. The password goes to Steam and is not saved.', 'auth-context'),
      name.wrap, password.wrap, actions(submitButton('Sign in bot')),
    );
    f.addEventListener('submit', event => {
      event.preventDefault();
      const body = {accountName: name.input.value.trim(), password: password.input.value};
      password.input.value = '';
      run(() => start(body), () => { wantOther = false; });
    });
    return f;
  }

  function codeForm({kind, domain, wrongCode}) {
    const f = form();
    if (wrongCode) f.append(text('p', WRONG_CODE, 'auth-message'));
    const label = kind === 'email' ? `Code from your email (${String(domain ?? '')})` : 'Code from the Steam app';
    const code = field(label, {autocomplete: 'one-time-code', maxlength: '5', name: 'code', spellcheck: 'false', autocapitalize: 'characters', inputmode: 'text'});
    f.append(code.wrap);
    if (kind !== 'email') f.append(text('p', 'Or approve the sign-in in the Steam app.', 'auth-context'));
    f.append(actions(submitButton('Send code'), cancelButton()));
    f.addEventListener('submit', event => {
      event.preventDefault();
      const value = code.input.value.trim();
      run(() => submitCode(value));
    });
    return f;
  }

  function focusView() {
    const target = view.querySelector('input') || view.querySelector('button') || view.firstElementChild;
    if (!target) return;
    if (!target.matches('input, button')) target.setAttribute('tabindex', '-1');
    target.focus();
  }

  function render(signIn, botState, focus) {
    last = {signIn, botState};
    const step = signIn?.step ?? 'idle';
    const needs = NEEDS_SIGN_IN.has(botState) || wantOther;
    let key, build, message = '';
    if (step === 'code') { key = `code:${signIn.kind}:${!!signIn.wrongCode}`; build = () => codeForm(signIn); if (signIn.wrongCode) message = WRONG_CODE; }
    else if (step === 'signing-in') { key = 'progress'; message = 'Signing in…'; build = () => actions(text('p', 'Signing in…'), cancelButton()); }
    else if (step === 'failed') { key = `failed:${String(signIn.reason)}`; message = `Sign-in failed: ${String(signIn.reason)}`; build = () => accountForm(signIn.reason); }
    else if (needs) { key = 'account'; build = () => accountForm(null); }
    else if (step === 'done') { key = 'done'; message = 'Bot signed in.'; build = () => doc.createDocumentFragment(); }
    else {
      key = 'other';
      build = () => button('Use a different bot account', null, () => { wantOther = true; render(last.signIn, last.botState, true); });
    }
    if (key === shownKey) return;
    shownKey = key;
    view.replaceChildren(build());
    status.textContent = message;
    if (focus) focusView();
  }

  const update = (signIn, botState) => render(signIn, botState, false);

  return {element, update};
}
