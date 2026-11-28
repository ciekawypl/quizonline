import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

const PORT = 5180;
const BASE_URL = `http://localhost:${PORT}`;

const TEST_DB = path.resolve('test.db');

const RESPONSIVE = /responsywnosc\.e2e\.ts/;
const FUNCTIONAL = /(scenariusz|bezpieczenstwo)\.e2e\.ts/;

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	timeout: 120_000,
	expect: { timeout: 10_000 },
	fullyParallel: false,
	workers: 1,
	reporter: [['list'], ['html', { open: 'never' }]],
	use: {
		baseURL: BASE_URL,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure'
	},
	webServer: {
		command: `node -e "require('fs').rmSync('test.db', { force: true })" && npx prisma migrate deploy && npm run dev -- --port ${PORT} --strictPort`,
		url: BASE_URL,
		reuseExistingServer: false,
		timeout: 120_000,
		env: {
			DATABASE_URL: `file:${TEST_DB}`,
			DB_FILE: TEST_DB
		}
	},
	projects: [
		{ name: 'chromium', testMatch: FUNCTIONAL, use: { ...devices['Desktop Chrome'] } },
		{ name: 'firefox', testMatch: FUNCTIONAL, use: { ...devices['Desktop Firefox'] } },

		{ name: 'telefon-412', testMatch: RESPONSIVE, use: { ...devices['Pixel 7'] } },
		{ name: 'tablet-768', testMatch: RESPONSIVE, use: { ...devices['iPad Mini'], browserName: 'chromium' } },
		{
			name: 'laptop-1366',
			testMatch: RESPONSIVE,
			use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } }
		},
		{
			name: 'monitor-1920',
			testMatch: RESPONSIVE,
			use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } }
		}
	]
});
