// Builds dist/ for the end-to-end tests with a fake public Supabase config baked in, so the
// sign-in paths are active. e2e/fake-supabase.mjs answers that host inside the test browser.
import {execSync} from 'node:child_process';
const anonKey = 'e30.' + Buffer.from(JSON.stringify({role: 'anon'})).toString('base64url') + '.e2e';
execSync('npm run build', {stdio: 'inherit', env: {...process.env, SUPABASE_URL: 'https://e2e-test.supabase.co', SUPABASE_ANON_KEY: anonKey}});
