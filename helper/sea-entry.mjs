// Entry of the single-file helper (helper/build/sea-build.mjs bundles from here).
import {main} from './server.mjs';

main().catch(() => {
  console.error('The helper could not start.');
  process.exitCode = 1;
});
