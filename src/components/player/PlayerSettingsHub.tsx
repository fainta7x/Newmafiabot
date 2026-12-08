import { useEffect, useRef, useState } from 'react';
import './playerBookingSettingsDesktop.css';
import type { PlayerMeResponse } from '../../types/player.ts';
import PlayerMusicSlots from './PlayerMusicSlots.tsx';
import PlayerNotificationSettings from './PlayerNotificationSettings.tsx';
import PlayerInviteSettings from './PlayerInviteSettings.tsx';
import PlayerProfilePrivacySettings from './PlayerProfilePrivacySettings.tsx';
import PlayerProfileSettings from './PlayerProfileSettings.tsx';

const SETTINGS_SECTIONS = [['data','Данные'],['notifications','Уведомления'],['invites','Приглашения'],['privacy','Приватность'],['music','Музыка']] as const;
type SettingsSection = typeof SETTINGS_SECTIONS[number][0];

/** «Настройки» — the gear in the header (owner decision 2026-10-06): my details, notifications, privacy, music. */
export default function PlayerSettingsHub({ data, onPlayerChange }: { data: PlayerMeResponse; onPlayerChange?: (player: PlayerMeResponse['player']) => void }) {
  const [player, setPlayer] = useState(data.player);
  const [activeSection, setActiveSection] = useState<SettingsSection>('data');
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const sync = () => {
      const headerBottom = document.querySelector('[data-testid="player-top-bar"]')?.getBoundingClientRect().bottom || 56;
      let active: SettingsSection = 'data';
      for (const [id] of SETTINGS_SECTIONS) {
        const node = root.current?.querySelector(`#settings-${id}`);
        if (node && node.getBoundingClientRect().top <= headerBottom + 32) active = id;
      }
      const last = root.current?.querySelector('#settings-music');
      const footerTop = document.querySelector('[data-testid="player-bottom-nav"]')?.getBoundingClientRect().top || window.innerHeight;
      if (last && last.getBoundingClientRect().top < footerTop && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4) active = 'music';
      // An explicitly focused anchor remains selected while its start is visible,
      // including near the document end where the browser cannot align it at the top.
      const focused = document.activeElement;
      for (const [id] of SETTINGS_SECTIONS) {
        const node = root.current?.querySelector(`#settings-${id}`);
        if (node && node === focused) {
          const top = node.getBoundingClientRect().top;
          if (top >= headerBottom - 1 && top < footerTop) active = id;
        }
      }
      setActiveSection(active);
    };
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    sync();
    return () => { window.removeEventListener('scroll', sync); window.removeEventListener('resize', sync); };
  }, []);
  const focusSection = (id: SettingsSection) => {
    setActiveSection(id);
    window.requestAnimationFrame(() => {
      root.current?.querySelector<HTMLElement>(`#settings-${id}`)?.focus({ preventScroll: true });
      setActiveSection(id);
    });
  };
  const updatePlayer = (next: PlayerMeResponse['player']) => { setPlayer(next); onPlayerChange?.(next); };
  return (
    <main ref={root} className="player-workspace-page min-h-screen bg-[#090a0d] px-3 pb-28 pt-3 text-white" data-testid="player-settings">
      <div className="player-workspace player-settings-page-layout mx-auto w-full max-w-[430px] space-y-4">
        <header className="px-1 pt-1">
          <h1 className="text-2xl font-semibold">Настройки</h1>
          <p className="mt-1 text-xs leading-5 text-white/40">Мои данные, уведомления, приглашения, кто видит профиль и музыка для вечера</p>
        </header>
        <nav aria-label="Разделы настроек" className="player-settings-toc flex gap-2 overflow-x-auto pb-1">{SETTINGS_SECTIONS.map(([id,label]) => <a key={id} href={`#settings-${id}`} onClick={() => focusSection(id)} aria-current={activeSection === id ? 'location' : undefined} className="ds-focus-ring inline-flex min-h-11 shrink-0 items-center rounded-xl border border-white/10 px-3 text-xs text-white/75">{label}</a>)}</nav>
        <div className="player-settings-forms min-w-0 space-y-4">
        <div id="settings-data" tabIndex={-1} role="region" aria-label="Данные" className="scroll-mt-20"><PlayerProfileSettings player={player} onPlayerChange={updatePlayer} /></div>
        <section id="settings-notifications" tabIndex={-1} aria-label="Уведомления" className="scroll-mt-20"><p className="mb-1 text-xs text-white/55">Изменения сохраняются сразу</p><PlayerNotificationSettings nickname={player.nickname} /></section>
        <section id="settings-invites" tabIndex={-1} aria-label="Приглашения" className="scroll-mt-20"><p className="mb-1 text-xs text-white/55">Изменения сохраняются сразу</p><PlayerInviteSettings /></section>
        <section id="settings-privacy" tabIndex={-1} aria-label="Приватность" className="scroll-mt-20"><p className="mb-1 text-xs text-white/55">Изменения сохраняются сразу</p><PlayerProfilePrivacySettings /></section>
        <details id="settings-music" tabIndex={-1} aria-label="Музыка" className="scroll-mt-20 rounded-2xl border border-white/10 bg-white/[.03] p-4">
          <summary className="cursor-pointer font-semibold">Моя музыка для вечера</summary>
          <div className="mt-4"><PlayerMusicSlots /></div>
        </details>
        </div>
      </div>
    </main>
  );
}
