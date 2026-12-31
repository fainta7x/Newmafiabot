import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: ['table-display.spec.mjs', 'vk-manual-photos-mobile.spec.mjs', 'drawing-telephone-activity.spec.mjs', 'tournament-results-publication.spec.mjs', 'tournament-active-seating.spec.mjs', 'tournament-public-link.spec.mjs', 'tournament-initial-seating.spec.mjs', 'live-broadcast-deal-preview.spec.mjs', 'vip-settings-preview.spec.mjs', 'player-avatar-quality.spec.mjs', 'tournament-virtual-deal.spec.mjs', 'club-followups.spec.mjs', 'organizer-debts-hygiene.spec.mjs', 'publication-recovery.spec.mjs', 'connections-metrics-content.spec.mjs', 'community-structure.spec.mjs', 'lfg-panel.spec.mjs', 'community-results-context.spec.mjs', 'community-content-detail.spec.mjs', 'community-content-preview.spec.mjs', 'community-menu-context.spec.mjs', 'community-progress-menu.spec.mjs', 'current-booking-preview.spec.mjs', 'player-continuity-preview.spec.mjs', 'evening-prices-preview.spec.mjs', 'owner-evenings-preview.spec.mjs', 'gomafia-career-preview.spec.mjs', 'trophy-cabinet-preview.spec.mjs', 'achievement-paths-preview.spec.mjs', 'cabinet-desktop-layout.spec.mjs', 'desktop-workspaces.spec.mjs', 'crm-analytics-preview.spec.mjs', 'player-game-detail-preview.spec.mjs', 'live-reveal-preview.spec.mjs', 'trophy-icons-preview.spec.mjs', 'project-board-preview.spec.mjs', 'live-broadcast-reveal-preview.spec.mjs', 'crm-evening-roster.spec.mjs', 'crm-evenings.spec.mjs', 'crm-player-role-save.spec.mjs', 'live-game-compact-layout.spec.mjs', 'ui-preview.spec.mjs', 'mobile-usability.spec.mjs', 'crm-visual-audit.spec.mjs', 'player-cabinet-visual-audit.spec.mjs', 'telegram-webapp-viewport.spec.mjs', 'split-vote-preview.spec.mjs', 'poker-visual.spec.mjs', 'protocol-window-preview.spec.mjs', 'layout-audit-detector.spec.mjs', 'live-game-text-audit.spec.mjs', 'evening-game-create-audit.spec.mjs', 'evening-games-audit.spec.mjs', 'leads-tab-audit.spec.mjs', 'evening-seating-audit.spec.mjs', 'colour-reading-audit.spec.mjs', 'live-checkpoint-offer-audit.spec.mjs', 'free-game.spec.mjs', 'evening-silent-cancel.spec.mjs', 'app-read-cache.spec.mjs'],
  ...(process.env.UI_PREVIEW_SPECS ? { testMatch: process.env.UI_PREVIEW_SPECS.split(',').filter(Boolean) } : {}),
  // Only the paired full CI plan excludes this file from the ordinary suite.
  // Local and focused runs still include it normally; the dedicated config restores it explicitly.
  ...(process.env.UI_PREVIEW_MODE === 'full' && process.env.UI_PREVIEW_SPLIT_LIVE_AUDIT === 'true'
    ? { testIgnore: ['**/live-game-text-audit.spec.mjs'] } : {}),
  timeout: 30_000,
  expect: { timeout: 8_000 },
  workers: 1,
  retries: 0,
  outputDir: './preview-results',
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    channel: process.env.CI ? 'chrome' : undefined,
    viewport: { width: 390, height: 713 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js temp/ui-preview --host 127.0.0.1 --port 4173 --strictPort',
    cwd: '..',
    url: 'http://127.0.0.1:4173/preview/index.html',
    timeout: 30_000,
    reuseExistingServer: false,
  },
});
