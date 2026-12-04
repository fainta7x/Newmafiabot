import { installAppReadCache } from './lib/appReadCache.ts';
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import JudgeGameMusicController from "./components/JudgeGameMusicController.tsx";
import ScopedEveningDeathProtocolBridge from "./components/crm/ScopedEveningDeathProtocolBridge.tsx";
import LiveGameResumeBridge from "./components/crm/LiveGameResumeBridge.tsx";
import AppErrorBoundary from "./components/ui/AppErrorBoundary.tsx";
import { AppConfirmHost } from "./components/ui/AppConfirmHost.tsx";
import TestEnvironmentGate from "./components/TestEnvironmentGate.tsx";
import { initializeCrmPrimaryTitleOwnership } from "./lib/crmPrimaryTitleOwnership.ts";
import { initializeTelegramWebAppViewport } from "./lib/telegramWebAppViewport.ts";
import { installUiTelemetry } from "./lib/uiTelemetry.ts";
import { installPresence } from "./lib/presence.ts";
import "./index.css";
import "./styles/design-system.css";
import "./styles/telegram-viewport.css";
import "./releasePolish.css";
import "./components/crm/liveGameJudge.css";
import "./components/crm/liveGameDesktopParity.css";
import "./components/crm/liveGameCabinetShell.css";
import "./components/crm/liveGameSeatCabinet.css";
import "./components/crm/liveGameNightReadability.css";
import "./components/crm/liveGameRecoveryPolish.css";
import "./components/crm/liveGameDeathProtocolCabinet.css";
import "./components/crm/liveGameTelegram.css";
// Final mobile seat/HUD geometry owner: match the judge trainer in the actual game.
import "./components/crm/liveGameMobileCenterPriority.css";
import "./components/crm/appWideDesktop.css";
import "./components/crm/liveGameWideDesktop.css";
import "./components/crm/liveGameSeatDisciplineClearance.css";
import "./components/crm/liveGameFoulMeter.css";
import "./components/crm/liveGameNightStage.css";
import "./components/crm/liveSeatGrid.css";
import "./components/public/liveBroadcastCompact.css";

installAppReadCache();
initializeTelegramWebAppViewport();
initializeCrmPrimaryTitleOwnership();
installUiTelemetry();
installPresence();

// After a deploy an open page may ask for a lazily loaded screen whose old file is gone: reload once to get
// the new build instead of «Не удалось открыть экран». The game in progress lives in device storage and resumes.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const key = 'mafia_chunk_reload_at';
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

// While the server restarts, the service worker shows «Приложение перезапускается» instead of a bare 503.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <TestEnvironmentGate>
        <App />
      <JudgeGameMusicController />
      <ScopedEveningDeathProtocolBridge />
      <LiveGameResumeBridge />
      <AppConfirmHost />
      </TestEnvironmentGate>
    </AppErrorBoundary>
  </React.StrictMode>
);
