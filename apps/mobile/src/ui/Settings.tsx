import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Switch, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Notifications from 'expo-notifications';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { decodeSetup } from '@daybook/core';
import { loadSyncConfig, saveSyncConfig, saveThemePref, sync, useSync } from '../store';
import { ensureExactAlarms, getExactReminders, rescheduleReminders, setExactReminders, setupNotifications } from '../reminders';
import { updateWidgets } from '../widget/handler';
import { fonts, usePalette, useThemePref } from '../theme';
import { Button, SectionTitle, Segmented, T } from './parts';

export function Settings({ onClose }: { onClose: () => void }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const s = useSync();
  const themePref = useThemePref();
  const [server, setServer] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [paste, setPaste] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [notif, setNotif] = useState<boolean | null>(null);
  const [exactOn, setExactOn] = useState(true);
  useEffect(() => {
    void getExactReminders().then(setExactOn);
  }, []);
  const [cam, requestCam] = useCameraPermissions();

  useEffect(() => {
    void loadSyncConfig().then((c) => setServer(c?.url ?? ''));
    void Notifications.getPermissionsAsync().then((r) => setNotif(r.granted));
  }, []);

  const connect = async (text: string) => {
    const cfg = decodeSetup(text);
    if (!cfg) {
      setPasteError("That doesn't look like a Daybook setup code.");
      return;
    }
    setPasteError('');
    setScanning(false);
    await saveSyncConfig(cfg);
    setServer(cfg.url);
    await sync.syncNow();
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
              On your laptop, open Daybook → Sync, and point the camera at the code.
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
              {!!server && (
                <T faint numberOfLines={1} style={{ fontSize: 13, marginTop: 4 }}>
                  {server}
                </T>
              )}
              <T muted style={{ fontSize: 14, marginTop: 10, lineHeight: 20 }}>
                Your calendar is stored on this phone and works offline. Sync swaps changes with your laptop whenever there's
                internet.
              </T>
              <View style={{ flexDirection: 'row', marginTop: 12, flexWrap: 'wrap' }}>
                <Button
                  label={server ? 'Scan again' : 'Scan code from laptop'}
                  kind="primary"
                  onPress={async () => {
                    if (!cam?.granted && !(await requestCam()).granted) return;
                    setScanning(true);
                  }}
                />
                {!!server && <Button label="Sync now" onPress={() => void sync.syncNow()} style={{ marginLeft: 6 }} />}
              </View>
              <TextInput
                value={paste}
                onChangeText={setPaste}
                onSubmitEditing={() => void connect(paste)}
                placeholder="…or paste a setup code"
                placeholderTextColor={p.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                style={{ marginTop: 12, height: 44, borderRadius: 10, paddingHorizontal: 12, backgroundColor: p.sunken, color: p.ink, fontFamily: fonts.regular }}
              />
              {!!pasteError && <T style={{ color: '#DC2626', fontSize: 13, marginTop: 6 }}>{pasteError}</T>}
              {!!server && (
                <Pressable
                  onPress={async () => {
                    await saveSyncConfig(null);
                    setServer('');
                    await sync.syncNow();
                  }}
                  style={{ marginTop: 12 }}
                >
                  <T faint style={{ fontSize: 13 }}>
                    Disconnect this phone
                  </T>
                </Pressable>
              )}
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
