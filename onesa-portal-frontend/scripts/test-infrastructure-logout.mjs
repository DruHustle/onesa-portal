import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Both frontend suites use the same browser regression as the deployed Worker.
const executable = process.env.INFRASTRUCTURE_CHROMIUM_EXECUTABLE ||
  (await import('@playwright/test')).chromium.executablePath();
const regression = fileURLToPath(new URL('../../infra/monitoring/infrastructure-auth.browser.test.mjs', import.meta.url));
const result = spawnSync(process.execPath, ['--test', regression], {
  env: {...process.env, INFRASTRUCTURE_CHROMIUM_EXECUTABLE: executable},
  stdio: 'inherit', timeout: 90_000,
});
if (result.error) throw result.error;
if (result.status !== 0) throw Error('IT Infrastructure browser regression failed');
