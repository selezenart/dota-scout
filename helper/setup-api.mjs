// helper/setup-api.mjs
// Actions behind the setup page. Only that page, served by this helper on this computer, may
// call them: exact local Origin, JSON body and the per-run token the helper put into the page.
// No CORS headers, so no other site (the board included) can call or read them.
import {timingSafeEqual} from 'node:crypto';

const MAX_BODY = 4096;
const localOrigins = port => [`http://127.0.0.1:${port}`, `http://localhost:${port}`];

function sameToken(given, expected) {
  if (typeof given !== 'string' || !expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export function setupRequestAllowed({method, headers, port, setupToken}) {
  if (!sameToken(headers['x-setup-token'], setupToken)) return false;
  if (method === 'GET') {
    // Same-origin GETs carry no Origin header; a foreign Origin or a cross-site fetch is refused.
    if (headers.origin !== undefined && !localOrigins(port).includes(headers.origin)) return false;
    return !headers['sec-fetch-site'] || ['same-origin', 'none'].includes(headers['sec-fetch-site']);
  }
  if (method !== 'POST') return false;
  if (!localOrigins(port).includes(headers.origin)) return false;
  return /^application\/json\s*(;|$)/i.test(headers['content-type'] || '');
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) return {tooLarge: true};
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {value: {}};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? {value} : {invalid: true};
  } catch {
    return {invalid: true};
  }
}

export function createSetupApi({setupToken, port, getState, signIn, controller, autostart, onStop}) {
  const portNow = typeof port === 'function' ? port : () => port;
  const json = (send, status, body) => send(status, {'Content-Type': 'application/json; charset=utf-8'}, JSON.stringify(body));
  const badRequest = message => Object.assign(new Error(message), {status: 400});

  const actions = {
    'sign-in': async body => ({signIn: await signIn.start({accountName: body.accountName, password: body.password})}),
    'guard-code': async body => ({signIn: signIn.submitCode(body.code)}),
    'sign-in-cancel': async () => { signIn.cancel(); return {signIn: signIn.state()}; },
    'sign-out': async () => { signIn.cancel(); await controller.signOut(); return {ok: true}; },
    check: async () => controller.checkNow(),
    autostart: async body => {
      if (typeof body.on !== 'boolean') throw badRequest('"on" must be true or false.');
      return autostart.set(body.on);
    },
    stop: async () => { setImmediate(onStop); return {ok: true}; },
  };

  return {
    async handle(request, send) {
      const name = new URL(request.url, 'http://localhost').pathname.slice('/setup/'.length);
      const isState = name === 'state';
      if (!isState && !Object.hasOwn(actions, name)) return json(send, 404, {error: 'Not found'});
      const method = isState ? 'GET' : 'POST';
      if (request.method !== method) return send(405, {Allow: method});
      if (!setupRequestAllowed({method: request.method, headers: request.headers, port: portNow(), setupToken})) {
        const wrongType = method === 'POST' && sameToken(request.headers['x-setup-token'], setupToken)
          && localOrigins(portNow()).includes(request.headers.origin);
        return json(send, wrongType ? 415 : 403, {error: 'Not allowed'});
      }
      if (isState) return json(send, 200, await getState());
      const body = await readJson(request);
      if (body.tooLarge) return json(send, 413, {error: 'Request too large'});
      if (body.invalid) return json(send, 400, {error: 'Invalid JSON'});
      try {
        return json(send, 200, await actions[name](body.value));
      } catch (error) {
        return json(send, error?.status || 400, {error: String(error?.message || 'Request failed')});
      }
    },
  };
}
