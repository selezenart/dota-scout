// Entry of the helper's setup page (built with npm run build:helper-page).
import '@fontsource-variable/inter';
import '../../../web/styles.css';
import './setup.css';
import {createApi, readSetupToken} from './api.js';
import {startSetupPage} from './app.js';

startSetupPage(document, createApi({token: readSetupToken(document)}));
