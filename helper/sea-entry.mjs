// Entry of the single-file helper (helper/build/sea-build.mjs bundles from here).
import {main} from './server.mjs';

main().catch(error => {
  console.error(`The helper could not start: ${error?.message ?? error}`);
  process.exitCode = 1;
});
