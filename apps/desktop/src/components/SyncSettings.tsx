import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CloudError,
  DEFAULT_SERVER,
  decodeCode,
  deviceIdOf,
  encodeSetup,
  isAccountToken,
  validServerUrl,
  type CloudAccount,
  type CloudDevice,
  type SyncClient,
  type SyncConfig,
} from '@daybook/core';
import { cloud, loadSyncConfig, switchSyncConfig, useSync } from '../sync';

const DEVICE_NAME = 'Laptop';

/** Small status line for the sidebar; opens the settings dialog. */
export function SyncStatus({ onOpen }: { onOpen: () => void }) {
  const s = useSync();
  useTick(30_000);
  return (
    <button className={`sync-status is-${s.status}`} onClick={onOpen} title="Sync settings">
      <span className="sync-dot" />
      {s.status === 'off' ? 'Sync is off · Set up' : statusText(s)}
    </button>
  );
}

export function SyncSettings({ onClose }: { onClose: () => void }) {
  const [, rerender] = useState(0);
  const [pairOnOpen, setPairOnOpen] = useState(false);
  const cfg = loadSyncConfig();
  const changed = useCallback((pair = false) => {
    setPairOnOpen(pair);
    rerender((n) => n + 1);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="editor sync-dialog" role="dialog" aria-modal="true" aria-label="Sync">
        <div className="editor-top">
          <h2 className="dialog-title">{cfg ? 'Sync' : 'Sync your devices'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {!cfg ? (
          <SetupView onDone={changed} />
        ) : isAccountToken(cfg.token) ? (
          <AccountView key={cfg.url + cfg.token} cfg={cfg} pairOnOpen={pairOnOpen} onDone={changed} />
        ) : (
          <LegacyView cfg={cfg} onDone={changed} />
        )}
      </div>
    </div>
  );
}

// ---- not set up ----------------------------------------------------------------

function SetupView({ onDone }: { onDone: (pair?: boolean) => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [code, setCode] = useState('');
  const [server, setServer] = useState('');
  const [signupKey, setSignupKey] = useState('');

  const run = async (label: string, make: () => Promise<SyncConfig>, pair: boolean) => {
    setBusy(label);
    setError('');
    try {
      await switchSyncConfig(await make());
      onDone(pair);
    } catch (e) {
      setError(message(e));
      setBusy('');
    }
  };

  const join = async (): Promise<SyncConfig> => {
    const c = decodeCode(code);
    if (!c) throw new Error("That isn't a Daybook pairing code.");
    return c.kind === 'pair' ? cloud.claim(c.server, c.ticket, DEVICE_NAME) : c.config;
  };

  const ownServer = async (): Promise<SyncConfig> => {
    if (!validServerUrl(server)) throw new Error("That server address doesn't look right, e.g. https://daybook.you.workers.dev");
    return cloud.createAccount(server.trim(), DEVICE_NAME, signupKey.trim() || undefined);
  };

  return (
    <>
      <p className="dialog-copy">
        Keep this laptop and your phone in step. No account, no password: each device gets its own key.
      </p>
      <button className="btn-primary btn-wide" disabled={!!busy} onClick={() => run('setup', () => cloud.createAccount(DEFAULT_SERVER, DEVICE_NAME), true)}>
        {busy === 'setup' ? (
          <>
            <span className="spinner" /> Setting up…
          </>
        ) : (
          'Set up sync'
        )}
      </button>
      <p className="sync-note is-center">Your calendar stays on this laptop and works offline. Sync runs on Daybook Cloud.</p>
      {error && <p className="form-error">{error}</p>}

      <div className="sync-more">
        <button className="link-btn" onClick={() => setMore(!more)}>
          {more ? 'Hide other options' : 'Other options'}
        </button>
      </div>
      {more && (
        <div className="sync-advanced">
          <div className="field">
            <span className="field-label">Join</span>
            <div className="field-body">
              <div className="key-row">
                <input
                  className="text-input mono"
                  placeholder="Paste a code from another device"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  spellCheck={false}
                />
                <button className="btn-ghost" disabled={!code.trim() || !!busy} onClick={() => run('join', join, false)}>
                  Join
                </button>
              </div>
            </div>
          </div>
          <div className="field">
            <span className="field-label">Own server</span>
            <div className="field-body">
              <input
                className="text-input"
                placeholder="https://daybook.you.workers.dev"
                value={server}
                onChange={(e) => setServer(e.target.value)}
                spellCheck={false}
              />
              <input
                className="text-input"
                type="password"
                placeholder="Signup key (only if your server has one)"
                value={signupKey}
                onChange={(e) => setSignupKey(e.target.value)}
                spellCheck={false}
              />
              <button className="btn-ghost" disabled={!server.trim() || !!busy} onClick={() => run('own', ownServer, true)}>
                Create an account there
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ---- connected (account) -------------------------------------------------------

function AccountView({ cfg: given, pairOnOpen, onDone }: { cfg: SyncConfig; pairOnOpen: boolean; onDone: (pair?: boolean) => void }) {
  // The parent reads the config afresh on every render; keep one copy (the view is keyed by
  // account) so a sync status change doesn't swap the QR code mid-scan.
  const [cfg] = useState(given);
  const s = useSync();
  const [info, setInfo] = useState<CloudAccount | null>(null);
  const [loadError, setLoadError] = useState<CloudError | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [pairing, setPairing] = useState(pairOnOpen);
  const [joined, setJoined] = useState('');
  const [claudeUrl, setClaudeUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState('');

  const load = useCallback(async () => {
    try {
      const a = await cloud.account(cfg);
      setInfo(a);
      setLoadError(null);
      return a;
    } catch (e) {
      setLoadError(e instanceof CloudError ? e : new CloudError(0, message(e)));
      return null;
    }
  }, [cfg]);
  useEffect(() => {
    void load();
  }, [load]);
  // Re-read when the sync status changes (e.g. after reconnecting).
  useEffect(() => {
    if (s.status === 'idle' && loadError?.status === 0) void load();
  }, [s.status, loadError, load]);
  useEffect(() => {
    if (!confirm) return;
    const id = setTimeout(() => setConfirm(''), 4000);
    return () => clearTimeout(id);
  }, [confirm]);

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy('');
    }
  };
  /** Destructive buttons need a second click. */
  const twice = (id: string, fn: () => Promise<void>) => {
    if (confirm !== id) return setConfirm(id);
    setConfirm('');
    void act(id, fn);
  };

  const onJoined = useCallback((name: string) => {
    setPairing(false);
    setJoined(name);
  }, []);

  const stopHere = async () => {
    await switchSyncConfig(null);
    onDone();
  };

  if (loadError?.status === 401) {
    return (
      <>
        <p className="dialog-copy">
          This laptop isn't connected to sync any more: it was removed from another device, or the account was deleted. Your
          calendar is still here.
        </p>
        <button className="btn-primary" onClick={() => void act('reset', stopHere)}>
          Set up sync again
        </button>
      </>
    );
  }

  const newClaudeLink = () =>
    act('claude', async () => {
      setClaudeUrl(await cloud.connectClaude(cfg));
      setCopied(false);
      await load();
    });

  return (
    <>
      <div className="sync-head">
        <span className={`sync-status is-${s.status} is-static`}>
          <span className="sync-dot" />
          {statusText(s)}
        </span>
        {cfg.url !== DEFAULT_SERVER && <span className="sync-note">· {hostOf(cfg.url)}</span>}
      </div>

      <section className="sync-sec">
        <h3 className="sec-title">Devices</h3>
        {info ? (
          info.devices.map((d) => (
            <DeviceRow
              key={d.id}
              d={d}
              confirming={confirm === `rm:${d.id}`}
              busy={busy === `rm:${d.id}`}
              onRemove={() =>
                twice(`rm:${d.id}`, async () => {
                  await cloud.removeDevice(cfg, d.id);
                  await load();
                })
              }
            />
          ))
        ) : (
          <p className="sync-note">{loadError ? "Can't reach the server right now. Your calendar still works offline." : 'Loading…'}</p>
        )}
        {joined && <p className="sync-ok">✓ {joined} is connected and syncing.</p>}
        {pairing ? (
          <PairPanel cfg={cfg} reload={load} onJoined={onJoined} onClose={() => setPairing(false)} />
        ) : (
          info && (
            <button
              className="btn-ghost add-device"
              onClick={() => {
                setJoined('');
                setPairing(true);
              }}
            >
              + Add a phone
            </button>
          )
        )}
      </section>

      {info && (
        <section className="sync-sec">
          <h3 className="sec-title">Claude</h3>
          {claudeUrl ? (
            <>
              <div className="key-row">
                <input className="text-input mono" readOnly value={claudeUrl} onFocus={(e) => e.target.select()} />
                <button
                  className="btn-ghost"
                  onClick={() => {
                    void copyText(claudeUrl);
                    setCopied(true);
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="sync-note">
                In Claude, open Settings → Connectors → Add custom connector and paste this link. Keep it private: anyone with it
                can see and change your calendar.
              </p>
            </>
          ) : info.claudeConnected ? (
            <div className="row-actions">
              <span className="sync-ok">Connected</span>
              <span className="spacer" />
              <button className="btn-ghost" disabled={!!busy} onClick={newClaudeLink}>
                New link
              </button>
              <button
                className="btn-ghost is-muted"
                disabled={!!busy}
                onClick={() =>
                  act('claude-off', async () => {
                    await cloud.disconnectClaude(cfg);
                    await load();
                  })
                }
              >
                Turn off
              </button>
            </div>
          ) : (
            <>
              <p className="sync-note is-top">Let Claude read and add to your calendar, even by voice.</p>
              <button className="btn-primary" disabled={!!busy} onClick={newClaudeLink}>
                {busy === 'claude' ? (
                  <>
                    <span className="spinner" /> Connecting…
                  </>
                ) : (
                  'Connect Claude'
                )}
              </button>
            </>
          )}
        </section>
      )}

      {error && <p className="form-error">{error}</p>}
      <div className="sync-danger">
        <button
          className="link-btn"
          disabled={!!busy}
          onClick={() =>
            twice('leave', async () => {
              try {
                await cloud.removeDevice(cfg, deviceIdOf(cfg.token) ?? '');
              } catch (e) {
                if (!(e instanceof CloudError && e.status === 401)) throw e;
              }
              await stopHere();
            })
          }
        >
          {confirm === 'leave' ? 'Click again to stop syncing this laptop' : 'Leave sync on this laptop'}
        </button>
        <span className="spacer" />
        {info && (
          <button
            className="link-btn is-danger"
            disabled={!!busy}
            onClick={() =>
              twice('delete', async () => {
                await cloud.deleteAccount(cfg);
                await stopHere();
              })
            }
          >
            {confirm === 'delete' ? 'Click again to delete it for every device' : 'Delete account'}
          </button>
        )}
      </div>
      {(confirm === 'delete' || confirm === 'leave') && (
        <p className="sync-note">
          {confirm === 'delete'
            ? 'Deletes your synced calendar from the server and disconnects every device. Each device keeps its own copy.'
            : 'This laptop stops syncing but keeps its calendar. Your other devices carry on.'}
        </p>
      )}
    </>
  );
}

function DeviceRow({ d, confirming, busy, onRemove }: { d: CloudDevice; confirming: boolean; busy: boolean; onRemove: () => void }) {
  const phone = !/laptop|desktop|pc|mac|windows/i.test(d.name);
  return (
    <div className="device">
      <span className="device-ico" aria-hidden>
        {phone ? (
          <svg width="14" height="16" viewBox="0 0 14 16">
            <rect x="3" y="1" width="8" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        ) : (
          <svg width="18" height="16" viewBox="0 0 18 16">
            <rect x="3" y="3" width="12" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M1.5 13.5h15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
      </span>
      <span className="device-text">
        <span className="device-name">{d.name}</span>
        <span className="device-sub">{d.current ? 'This laptop' : seen(d.lastSeen)}</span>
      </span>
      {!d.current && (
        <button className={confirming ? 'btn-danger-ghost' : 'btn-ghost is-muted'} disabled={busy} onClick={onRemove}>
          {confirming ? 'Remove?' : 'Remove'}
        </button>
      )}
    </div>
  );
}

/** The one-time QR code; watches for the new device to show up. */
function PairPanel({
  cfg,
  reload,
  onJoined,
  onClose,
}: {
  cfg: SyncConfig;
  reload: () => Promise<CloudAccount | null>;
  onJoined: (name: string) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState('');
  const [svg, setSvg] = useState('');
  const [expiresAt, setExpiresAt] = useState(0);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const known = useRef<string[] | null>(null);
  const now = useTick(1000);

  const make = useCallback(async () => {
    setError('');
    setSvg('');
    try {
      const a = await reload();
      if (a) known.current = a.devices.map((d) => d.id);
      const p = await cloud.pair(cfg);
      setCode(p.code);
      setExpiresAt(p.expiresAt);
      setCopied(false);
      setSvg(await QRCode.toString(p.code, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
    } catch (e) {
      setError(message(e));
    }
  }, [cfg, reload]);
  useEffect(() => {
    void make();
  }, [make]);

  // Every few seconds: has a new device joined?
  useEffect(() => {
    const id = setInterval(async () => {
      if (!known.current) return;
      const a = await reload();
      const fresh = a?.devices.find((d) => !known.current!.includes(d.id));
      if (fresh) onJoined(fresh.name);
    }, 3000);
    return () => clearInterval(id);
  }, [reload, onJoined]);

  const left = Math.max(0, Math.round((expiresAt - now) / 1000));
  const expired = !!code && left === 0;

  return (
    <div className="pair">
      {svg && !expired ? (
        <div className="pair-qr" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="pair-qr is-empty">{!error && !expired && <span className="spinner" />}</div>
      )}
      <div className="pair-copy">
        <strong>Scan with your phone</strong>
        <span>In Daybook on your phone, open Settings and tap Scan code from laptop.</span>
        {error ? (
          <span className="form-error">{error}</span>
        ) : (
          code && (
            <span className="sync-note">
              {expired ? 'This code has expired.' : `Works once · expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
            </span>
          )
        )}
        <div className="row-actions">
          {(expired || error) && (
            <button className="link-btn" onClick={() => void make()}>
              New code
            </button>
          )}
          {code && !expired && (
            <button
              className="link-btn"
              title="For a second laptop: paste it under Sync → Other options → Join"
              onClick={() => {
                void copyText(code);
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy code'}
            </button>
          )}
          <button className="link-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- older self-hosted server (one shared key) ----------------------------------

function LegacyView({ cfg, onDone }: { cfg: SyncConfig; onDone: (pair?: boolean) => void }) {
  const s = useSync();
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void QRCode.toString(encodeSetup(cfg), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setQr);
  }, [cfg]);

  const toCloud = async () => {
    setBusy(true);
    setError('');
    try {
      await switchSyncConfig(await cloud.createAccount(DEFAULT_SERVER, DEVICE_NAME));
      onDone(true);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="sync-head">
        <span className={`sync-status is-${s.status} is-static`}>
          <span className="sync-dot" />
          {statusText(s)}
        </span>
        <span className="sync-note">· {hostOf(cfg.url)}</span>
      </div>
      <p className="dialog-copy">
        This laptop syncs through your own server with one shared key. Daybook Cloud adds one-scan pairing, live updates and a
        Claude link per account.
      </p>
      <button className="btn-primary" disabled={busy} onClick={toCloud}>
        {busy ? (
          <>
            <span className="spinner" /> Moving…
          </>
        ) : (
          'Switch to Daybook Cloud'
        )}
      </button>
      <p className="sync-note">Uploads this laptop's calendar to Daybook Cloud. Then scan the new code with your phone.</p>
      {error && <p className="form-error">{error}</p>}
      {qr && (
        <div className="pair">
          <div className="pair-qr" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="pair-copy">
            <strong>Connect a phone to this server</strong>
            <span>In Daybook on your phone, open Settings and scan this code.</span>
          </div>
        </div>
      )}
      <div className="sync-danger">
        <button
          className="link-btn"
          onClick={async () => {
            await switchSyncConfig(null);
            onDone();
          }}
        >
          Stop syncing this laptop
        </button>
      </div>
    </>
  );
}

// ---- bits ------------------------------------------------------------------------

function statusText(s: SyncClient): string {
  return s.status === 'off'
    ? 'Not set up'
    : s.status === 'syncing'
      ? 'Syncing…'
      : s.status === 'offline'
        ? 'Offline · will sync later'
        : s.status === 'error'
          ? s.lastError || 'Sync problem'
          : `Synced ${ago(s.lastSyncedAt)}`;
}

function ago(d: Date | null): string {
  if (!d) return '';
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/** The server refreshes "last seen" every 10 minutes or so. */
function seen(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 15) return 'Active now';
  if (m < 60) return `Last seen ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Last seen ${h} h ago`;
  const days = Math.round(h / 24);
  return `Last seen ${days} day${days === 1 ? '' : 's'} ago`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.createElement('textarea');
    el.value = text;
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    el.remove();
  }
}

/** Re-renders every `ms` and returns the current time. */
function useTick(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
