import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

execFileSync(
  process.execPath,
  ['node_modules/playwright/cli.js', 'install', 'chromium'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: resolve('.playwright-browsers'),
    },
  },
);
