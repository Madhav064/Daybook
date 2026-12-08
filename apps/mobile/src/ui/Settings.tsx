import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Switch, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Notifications from 'expo-notifications';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloudError, decodeCode, deviceIdOf, isAccountToken, type CloudAccount, type SyncConfig } from '@daybook/core';
import { cloud, deviceName, loadSyncConfig, saveThemePref, switchSyncConfig, sync, useSync } from '../store';
import { ensureExactAlarms, getExactReminders, rescheduleReminders, setExactReminders, setupNotifications } from '../reminders';
import { updateWidgets } from '../widget/handler';
import { fonts, usePalette, useThemePref } from '../theme';
import { Button, SectionTitle, Segmented, T } from './parts';

export function Settings({ onClose }: { onClose: () => void }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const s = useSync();
  const themePref = useThemePref();
  const [cfg, setCfg] = useState<SyncConfig | null | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const [paste, setPaste] = useState('');
  const [syncError, setSyncError] = useState('');
  const [joined, setJoined] = useState(false);
  const handling = useRef(false);
  const [notif, setNotif] = useState<boolean | null>(null);
  const [exactOn, setExactOn] = useState(true);
  useEffect(() => {
    void getExactReminders().then(setExactOn);
  }, []);
  const [cam, requestCam] = useCameraPermissions();

  const reloadCfg = useCallback(() => loadSyncConfig().then(setCfg), []);
  useEffect(() => {
    void reloadCfg();
    void Notifications.getPermissionsAsync().then((r) => setNotif(r.granted));
  }, [reloadCfg]);

  /** A scanned or pasted code: a one-time pairing code, or an older setup code. */
  const connect = async (text: string) => {
    if (handling.current) return; // the camera reports the same code many times a second
    const code = decodeCode(text);
    if (!code) {
      setSyncError("That doesn't look like a Daybook code.");
      return;
    }
    handling.current = true;
    setScanning(false);
    setSyncError('');
    try {
      const next = code.kind === 'pair' ? await cloud.claim(code.server, code.ticket, deviceName()) : code.config;
      await switchSyncConfig(next);
      setPaste('');
      setJoined(true);
      await reloadCfg();
    } catch (e) {
      setSyncError(
        e instanceof CloudError && e.status === 410
          ? 'That code was already used or has expired. Show a new one on your laptop.'
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      handling.current = false;
    }
  };

  const leave = async () => {
    await switchSyncConfig(null);
    setJoined(false);
    await reloadCfg();
  };

  const status =
    s.status === 'off'
      ? 'Not connected'
      : s.status === 'syncing'
        ? 'Syncing…'
        : s.status === 'offline'
          ? 'Offline · will sync when back online'
          : s.status === 'error'
            ? s.lastError || 'Sync problem'
            : `Synced ${s.lastSyncedAt ? s.lastSyncedAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''}`;
  const dot = { idle: '#16A34A', syncing: p.accent, offline: '#CA8A04', error: '#DC2626', off: p.ink3 }[s.status];

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: p.bg, paddingTop: insets.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 10 }}>
          <T serif style={{ fontSize: 32, flex: 1 }}>
            Settings
          </T>
          <Button label="Done" onPress={onClose} />
        </View>

        {scanning ? (
          <View style={{ flex: 1, padding: 20 }}>
            <T muted style={{ marginBottom: 12 }}>
              On your laptop, open Daybook, click the sync status at the bottom left, and point the camera at the code.
            </T>
            <View style={{ flex: 1, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000' }}>
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={({ data }) => void connect(data)}
              />
            </View>
            <Button label="Cancel" onPress={() => setScanning(false)} style={{ marginTop: 12 }} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
            <SectionTitle>Sync with your laptop</SectionTitle>
            <View style={{ padding: 16, borderRadius: 16, backgroundColor: p.surface, borderWidth: 1, borderColor: p.line }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot, marginRight: 8 }} />
                <T weight="medium">{status}</T>
              </View>
              {joined && (
                <T style={{ color: '#16A34A', fontSize: 14, marginTop: 8 }} weight="medium">
                  ✓ You're synced. Changes now show up on both devices.
                </T>
              )}

              {cfg && isAccountToken(cfg.token) ? (
                <AccountPart cfg={cfg} onLeave={leave} />
              ) : (
                <>
                  {cfg ? (
                    <T muted style={{ fontSize: 14, marginTop: 10, lineHeight: 20 }}>
                      Syncing through your own server ({hostOf(cfg.url)}). To move to Daybook Cloud, open Sync on your laptop, choose
                      Switch to Daybook Cloud, then scan the new code here.
                    </T>
                  ) : (
                    <T muted style={{ fontSize: 14, marginTop: 10, lineHeight: 20 }}>
                      Your calendar is stored on this phone and works offline. To sync it with your laptop, open Daybook there,
                      click Set up sync, then scan the code it shows.
                    </T>
                  )}
                  <View style={{ flexDirection: 'row', marginTop: 12, flexWrap: 'wrap' }}>
                    <Button
                      label={cfg ? 'Scan new code' : 'Scan code from laptop'}
                      kind="primary"
                      onPress={async () => {
                        if (!cam?.granted && !(await requestCam()).granted) return;
                        setSyncError('');
                        setScanning(true);
                      }}
                    />
                    {!!cfg && <Button label="Sync now" onPress={() => void sync.syncNow()} style={{ marginLeft: 6 }} />}
                  </View>
                  <TextInput
                    value={paste}
                    onChangeText={setPaste}
                    onSubmitEditing={() => void connect(paste)}
                    placeholder="…or paste a code"
                    placeholderTextColor={p.ink3}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={{ marginTop: 12, height: 44, borderRadius: 10, paddingHorizontal: 12, backgroundColor: p.sunken, color: p.ink, fontFamily: fonts.regular }}
                  />
                  {!!cfg && (
                    <Pressable onPress={() => void leave()} style={{ marginTop: 12 }}>
                      <T faint style={{ fontSize: 13 }}>
                        Disconnect this phone
                      </T>
                    </Pressable>
                  )}
                </>
              )}
              {!!syncError && <T style={{ color: '#DC2626', fontSize: 13, marginTop: 8 }}>{syncError}</T>}
            </View>

            <View style={{ height: 24 }} />
            <SectionTitle>Appearance</SectionTitle>
            <View style={{ padding: 16, borderRadius: 16, backgroundColor: p.surface, borderWidth: 1, borderColor: p.line }}>
              <Segmented
                value={themePref}
                onChange={(v) => {
                  void saveThemePref(v).then(updateWidgets);
                }}
                options={[
                  { value: 'system', label: 'Match phone' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ]}
              />
            </View>

            <View style={{ height: 24 }} />
            <SectionTitle>Reminders</SectionTitle>
            <View style={{ padding: 16, borderRadius: 16, backgroundColor: p.surface, borderWidth: 1, borderColor: p.line }}>
              <T weight="medium">{notif ? 'Notifications are on' : 'Notifications are off'}</T>
              <T muted style={{ fontSize: 14, marginTop: 6, lineHeight: 20 }}>
                Reminders are set on the phone itself, so they ring even without internet.
              </T>
              <View style={{ flexDirection: 'row', marginTop: 12, flexWrap: 'wrap' }}>
                {!notif && (
                  <Button
                    label="Turn on"
                    kind="primary"
                    onPress={async () => {
                      const ok = await setupNotifications();
                      setNotif(ok);
                      if (ok) void rescheduleReminders();
                    }}
                  />
                )}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: p.line }}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <T weight="medium">On-time reminders</T>
                  <T muted style={{ fontSize: 13.5, marginTop: 3, lineHeight: 19 }}>
                    Rings exactly on time, even with battery saving. Android shows a small alarm icon while a reminder is waiting.
                  </T>
                </View>
                <Switch
                  value={exactOn}
                  onValueChange={(v) => {
                    setExactOn(v);
                    void ensureExactAlarms().then(() => setExactReminders(v));
                  }}
                  trackColor={{ false: p.line2, true: p.ink }}
                  thumbColor={p.surface}
                />
              </View>
            </View>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

/** Devices on the account, and leaving. */
function AccountPart({ cfg, onLeave }: { cfg: SyncConfig; onLeave: () => Promise<void> }) {
  const p = usePalette();
  const [info, setInfo] = useState<CloudAccount | null>(null);
  const [loadError, setLoadError] = useState<CloudError | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setInfo(await cloud.account(cfg));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof CloudError ? e : new CloudError(0, String(e)));
    }
  }, [cfg]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!confirm) return;
    const id = setTimeout(() => setConfirm(''), 4000);
    return () => clearTimeout(id);
  }, [confirm]);

  const twice = (id: string, fn: () => Promise<void>) => {
    if (confirm !== id) return setConfirm(id);
    setConfirm('');
    setBusy(true);
    setError('');
    fn()
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  if (loadError?.status === 401) {
    return (
      <>
        <T muted style={{ fontSize: 14, marginTop: 10, lineHeight: 20 }}>
          This phone isn't connected any more: it was removed from another device, or the account was deleted. Your calendar is
          still here.
        </T>
        <Button label="Set up again" kind="primary" onPress={() => void onLeave()} style={{ marginTop: 12, alignSelf: 'flex-start' }} />
      </>
    );
  }

  return (
    <>
      <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: p.line, paddingTop: 10 }}>
        {info ? (
          info.devices.map((d) => (
            <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
              <View style={{ flex: 1 }}>
                <T weight="medium">{d.name}</T>
                <T faint style={{ fontSize: 13, marginTop: 1 }}>
                  {d.current ? 'This phone' : seen(d.lastSeen)}
                </T>
              </View>
              {!d.current && (
                <Button
                  label={confirm === d.id ? 'Remove?' : 'Remove'}
                  kind={confirm === d.id ? 'danger' : 'ghost'}
                  disabled={busy}
                  onPress={() =>
                    twice(d.id, async () => {
                      await cloud.removeDevice(cfg, d.id);
                      await load();
                    })
                  }
                />
              )}
            </View>
          ))
        ) : (
          <T faint style={{ fontSize: 13.5 }}>
            {loadError ? "Can't reach the server right now. Your calendar still works offline." : 'Loading…'}
          </T>
        )}
      </View>
      <View style={{ flexDirection: 'row', marginTop: 8, flexWrap: 'wrap' }}>
        {/* Text button: pull it left so its label lines up with the text above. */}
        <Button label="Sync now" onPress={() => void sync.syncNow()} style={{ marginLeft: -16 }} />
      </View>
      {!!error && <T style={{ color: '#DC2626', fontSize: 13, marginTop: 6 }}>{error}</T>}
      <Pressable
        disabled={busy}
        onPress={() =>
          twice('leave', async () => {
            try {
              await cloud.removeDevice(cfg, deviceIdOf(cfg.token) ?? '');
            } catch (e) {
              if (!(e instanceof CloudError && e.status === 401)) throw e;
            }
            await onLeave();
          })
        }
        style={{ marginTop: 12 }}
      >
        <T faint style={{ fontSize: 13, color: confirm === 'leave' ? '#DC2626' : undefined }}>
          {confirm === 'leave' ? 'Tap again to stop syncing this phone (it keeps its calendar)' : 'Leave sync on this phone'}
        </T>
      </Pressable>
    </>
  );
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
  return url.replace(/^https?:\/\//, '').split('/')[0];
}
