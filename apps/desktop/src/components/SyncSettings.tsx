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

        <div className="field">
          <span className="field-label">Server</span>
          <div className="field-body">
            <input
              className="text-input"
              placeholder="https://daybook-sync.you.workers.dev  (or paste a setup code)"
              value={url}
              onChange={(e) => {
                // A pasted setup code fills in both the server and the key.
                const cfg = decodeSetup(e.target.value);
                if (cfg) {
                  setUrl(cfg.url);
                  setToken(cfg.token);
                } else setUrl(e.target.value);
              }}
              spellCheck={false}
            />
          </div>
        </div>
        <div className="field">
          <span className="field-label">Sync key</span>
          <div className="field-body">
            <div className="key-row">
              <input
                className="text-input mono"
                type={showKey ? 'text' : 'password'}
                placeholder="Paste or generate"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                spellCheck={false}
              />
              <button className="btn-ghost" onClick={() => setShowKey(!showKey)}>
                {showKey ? 'Hide' : 'Show'}
              </button>
              <button className="btn-ghost" onClick={() => { setToken(generateSyncKey()); setShowKey(true); }}>
                Generate
              </button>
            </div>
          </div>
        </div>

        {formError && <p className="form-error">{formError}</p>}
        <div className="sync-foot">
          <span className={`sync-status is-${s.status} is-static`}>
            <span className="sync-dot" />
            {s.status === 'off' ? 'Not set up' : s.status === 'idle' ? `Synced ${ago(s.lastSyncedAt)}` : s.lastError || s.status}
          </span>
          <span className="spacer" />
          <button className="btn-primary" onClick={save}>
            Save & sync
          </button>
        </div>

        {qr && (
          <div className="pair">
            <div className="pair-qr" dangerouslySetInnerHTML={{ __html: qr }} />
            <div className="pair-copy">
              <strong>Connect your phone</strong>
              <span>In Daybook on your phone, open Settings → Sync and scan this code.</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ago(d: Date | null): string {
  if (!d) return '';
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}
