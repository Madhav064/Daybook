import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { decodeSetup, encodeSetup, generateSyncKey, validServerUrl } from '@daybook/core';
import { loadSyncConfig, saveSyncConfig, useSync } from '../sync';

/** Small status line for the sidebar; opens the settings dialog. */
export function SyncStatus({ onOpen }: { onOpen: () => void }) {
  const s = useSync();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const label =
    s.status === 'off'
      ? 'Set up sync'
      : s.status === 'syncing'
        ? 'Syncing…'
        : s.status === 'offline'
          ? 'Offline · will sync later'
          : s.status === 'error'
            ? s.lastError || 'Sync problem'
            : `Synced ${ago(s.lastSyncedAt)}`;

  return (
    <button className={`sync-status is-${s.status}`} onClick={onOpen} title="Sync settings">
      <span className="sync-dot" />
      {label}
    </button>
  );
}

export function SyncSettings({ onClose }: { onClose: () => void }) {
  const s = useSync();
  const saved = loadSyncConfig();
  const [url, setUrl] = useState(saved?.url ?? '');
  const [token, setToken] = useState(saved?.token ?? '');
  const [qr, setQr] = useState('');
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (!saved) return setQr('');
    QRCode.toString(encodeSetup(saved), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setQr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved?.url, saved?.token]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const [formError, setFormError] = useState('');
  const save = () => {
    const u = url.trim();
    const t = token.trim();
    if (u && !validServerUrl(u)) {
      setFormError('That server address doesn\'t look right. Paste the setup code, or an address like https://….workers.dev');
      return;
    }
    if (u && !t) {
      setFormError('Add the sync key too (or paste the setup code into the Server box).');
      return;
    }
    setFormError('');
    saveSyncConfig(u && t ? { url: u, token: t } : null);
    void s.syncNow();
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="editor sync-dialog" role="dialog" aria-modal="true" aria-label="Sync">
        <div className="editor-top">
          <h2 className="dialog-title">Sync</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <p className="dialog-copy">
          Your calendar always lives on this laptop. Sync just keeps your phone up to date through your own
          small server, whenever there's internet.
        </p>
