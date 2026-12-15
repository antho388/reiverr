import type { PlaywrightTestConfig } from '@playwright/test';

// A smoke test of the built bundle, without a backend: the app has to boot
// and show its login form. The bundle is the one the backend serves.
const config: PlaywrightTestConfig = {
	webServer: {
		command: 'npm run build:here && npx vite preview --port 4173 --strictPort',
		port: 4173,
		timeout: 180_000
	},
	use: {
		baseURL: 'http://localhost:4173',
		// An installed browser in place of Playwright's own, such as chrome
		channel: process.env.PLAYWRIGHT_CHANNEL
	},
	testDir: 'tests',
	testMatch: /(.+\.)?(test|spec)\.[jt]s/
};

export default config;
