import React, { useEffect, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { AlertTriangle } from 'lucide-react';
import { registerAppConfirmHost, type AppConfirmRequest } from '../../lib/appConfirm.ts';

/** Mount once on a screen that asks questions through `appConfirm`. Centered, width-bounded, safe-area aware. */
export const AppConfirmHost: React.FC = () => {
  const [request, setRequest] = useState<AppConfirmRequest | null>(null);
  useEffect(() => registerAppConfirmHost((next) => setRequest(next)), []);
  if (!request) return null;
  const answer = (value: boolean) => { request.resolve(value); setRequest(null); };
  // Use the shared floating-dialog layer above ordinary sheets, not a fixed sibling of the app root.
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) answer(false); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[var(--ds-layer-critical)] bg-black/70" />
        <Dialog.Viewport className="fixed inset-0 z-[var(--ds-layer-critical)] flex items-center justify-center overflow-y-auto p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Dialog.Popup role="alertdialog" data-testid="app-confirm"
            className="w-full max-w-sm space-y-4 rounded-3xl border border-border-soft bg-surface-1 p-5 text-text-primary shadow-2xl outline-none">
            <div className="flex items-start gap-3">
              <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 ${request.danger ? 'text-danger' : 'text-warning'}`} />
              <div className="min-w-0">
                <Dialog.Title className="text-sm font-black">{request.title || (request.info ? 'Внимание' : 'Подтвердите действие')}</Dialog.Title>
                <Dialog.Description className="mt-1 break-words text-[13px] leading-5 text-text-secondary">{request.message}</Dialog.Description>
              </div>
            </div>
            <div className={`grid gap-2 ${request.info ? 'grid-cols-1' : 'grid-cols-2'}`}>
              {request.info ? null : <button type="button" onClick={() => answer(false)} className="min-h-11 rounded-xl border border-border-soft bg-surface-2 px-3 text-[13px] font-bold text-text-primary">Отмена</button>}
              <button type="button" data-testid="app-confirm-ok" onClick={() => answer(true)}
                className={`min-h-11 rounded-xl px-3 text-[13px] font-bold text-white ${request.danger ? 'bg-danger' : 'bg-accent'}`}>{request.info ? 'Понятно' : request.confirmLabel || 'Да'}</button>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
