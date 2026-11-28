// Shared fakes for the helper tests. Named .js so `node --test tests/*.mjs` does not run it.
import {EventEmitter} from 'node:events';

export function jwt(payload) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({alg: 'EdDSA'})}.${part(payload)}.signature`;
}

export class FakeSteamUser extends EventEmitter {
  static EResult = {5: 'InvalidPassword', 15: 'AccessDenied'};
  static last = null;
  constructor() {
    super();
    FakeSteamUser.last = this;
    this.loggedOnWith = null;
    this.loggedOff = false;
  }
  logOn(details) { this.loggedOnWith = details; }
  logOff() { this.loggedOff = true; }
  requestFreeLicense(apps, callback) { callback(); }
  gamesPlayed() {}
  sendToGC() {}
}
