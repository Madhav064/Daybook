import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseLocal, startOfDay, toDateKey } from '@daybook/core';
import { ensureReady, live, onWrite, sync } from './src/store';
import { rescheduleReminders, setupNotifications } from './src/reminders';
import { registerBackgroundSync } from './src/background';
import { updateWidgets } from './src/widget/handler';
import { useIsDark, usePalette } from './src/theme';
import { DayView } from './src/ui/DayView';
import { MonthView } from './src/ui/MonthView';
import { TasksView } from './src/ui/TasksView';
import { Editor, type EditorState } from './src/ui/Editor';
import { Settings } from './src/ui/Settings';
import { Segmented, T } from './src/ui/parts';

type Tab = 'day' | 'month' | 'tasks';

export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void ensureReady().then(() => setReady(true));
  }, []);
  return (
    <SafeAreaProvider>
      {ready ? <Main /> : <Splash />}
    </SafeAreaProvider>
  );
}

function Splash() {
  const p = usePalette();
  return <View style={{ flex: 1, backgroundColor: p.bg }} />;
}

function Main() {
  const p = usePalette();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('day');
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [settings, setSettings] = useState(false);

  // Start-up: reminders, background sync, first sync, keep the widget fresh.
  useEffect(() => {
    void setupNotifications().then(() => rescheduleReminders());
    void registerBackgroundSync();
    void sync.syncNow().then(updateWidgets);
    live.start();

    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const off = onWrite((_items, source) => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void rescheduleReminders();
        void updateWidgets();
      }, 400);
      if (source === 'local') {
        clearTimeout(pushTimer);
        pushTimer = setTimeout(() => void sync.syncNow(), 1500);
      }
    });
    // The live link only runs while the app is in front; Android closes it in the background anyway.
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        live.start();
        void sync.syncNow();
      } else live.stop();
    });
    // With the live link up, the server tells us about changes, so a slow check-in is enough.
    const stale = (ms: number) => !sync.lastSyncedAt || Date.now() - sync.lastSyncedAt.getTime() > ms;
    const every = setInterval(
      () => AppState.currentState === 'active' && stale(live.connected ? 10 * 60_000 : 60_000) && void sync.syncNow(),
      60_000,
    );
    return () => {
      off();
      appState.remove();
      clearInterval(every);
      live.stop();
    };
  }, []);

  const openItem = useCallback((id: string, date: string) => setEditor({ mode: 'edit', id, date }), []);

  // Links from the widget: daybook://item?id=…&date=…  and  daybook://new
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      if (!url) return;
      const m = url.match(/^daybook:\/\/(\w+)\??(.*)$/);
      if (!m) return;
      const q = new URLSearchParams(m[2]);
      if (m[1] === 'item' && q.get('id')) {
        const date = q.get('date') ?? toDateKey(new Date());
        setDay(startOfDay(parseLocal(date)));
        setTab('day');
        openItem(q.get('id')!, date);
      } else if (m[1] === 'new') {
        setEditor({ mode: 'new', kind: 'event', date: new Date() });
      }
    };
    void Linking.getInitialURL().then(handle);
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    return () => sub.remove();
  }, [openItem]);

  // Tapping a reminder opens that item.
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const data = response?.notification.request.content.data as { id?: string; date?: string } | undefined;
    if (data?.id) openItem(data.id, data.date ?? toDateKey(new Date()));
  }, [response, openItem]);

  const today = startOfDay(new Date());
  const isToday = toDateKey(day) === toDateKey(today);

  return (
    <View style={{ flex: 1, backgroundColor: p.bg, paddingTop: insets.top }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12 }}>
        <View style={{ flex: 1 }}>
          <T weight="semibold" style={{ color: p.accent, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase' }}>
            {day.toLocaleDateString(undefined, { weekday: 'long' })}
          </T>
          <T serif style={{ fontSize: 38, lineHeight: 44 }}>
            {day.getDate()} <T serif faint style={{ fontSize: 38 }}>{day.toLocaleDateString(undefined, { month: 'long' })}</T>
          </T>
        </View>
        {!isToday && (
          <Pressable onPress={() => setDay(today)} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
            <T weight="medium" muted>
              Today
            </T>
          </Pressable>
        )}
        <Pressable onPress={() => setSettings(true)} style={{ paddingHorizontal: 10, paddingVertical: 8 }} accessibilityLabel="Settings">
          <T weight="medium" muted>
            Settings
          </T>
        </Pressable>
      </View>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'day', label: 'Day' },
          { value: 'month', label: 'Month' },
          { value: 'tasks', label: 'Tasks' },
        ]}
        style={{ marginHorizontal: 20, marginBottom: 14 }}
      />

      <View style={{ flex: 1 }}>
        {tab === 'day' && <DayView day={day} onPickDay={(d) => setDay(startOfDay(d))} onOpen={openItem} />}
        {tab === 'month' && (
          <MonthView
            day={day}
            onPickDay={(d) => {
              setDay(startOfDay(d));
              setTab('day');
            }}
          />
        )}
        {tab === 'tasks' && <TasksView onOpen={openItem} />}
      </View>

      <Pressable
        onPress={() => setEditor({ mode: 'new', kind: tab === 'tasks' ? 'task' : 'event', date: day })}
        accessibilityLabel="Add"
        style={({ pressed }) => ({
          position: 'absolute',
          right: 20,
          bottom: insets.bottom + 24,
          width: 58,
          height: 58,
          borderRadius: 29,
          backgroundColor: p.ink,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.85 : 1,
          elevation: 6,
          shadowColor: '#000',
          shadowOpacity: 0.2,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
        })}
      >
        <T style={{ color: p.surface, fontSize: 30, lineHeight: 34 }}>+</T>
      </Pressable>

      {editor && <Editor state={editor} onClose={() => setEditor(null)} />}
      {settings && <Settings onClose={() => setSettings(false)} />}
    </View>
  );
}
