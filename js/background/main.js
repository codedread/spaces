import { initializeServiceWorker } from './background.js';
import * as timing from '../timing.js';

console.log(`Spaces ${chrome.runtime.getManifest().version}`)
timing.mark('sw-start');
initializeServiceWorker();
