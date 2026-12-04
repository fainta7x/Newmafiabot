import { installAppReadCache } from './appReadCache.ts';
import { initializeCrmPrimaryTitleOwnership } from './crmPrimaryTitleOwnership.ts';
import { initializeTelegramWebAppViewport } from './telegramWebAppViewport.ts';
import '../styles/telegram-viewport.css';

installAppReadCache();
initializeTelegramWebAppViewport();
initializeCrmPrimaryTitleOwnership();
