import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseLocal, startOfDay, toDateKey } from '@daybook/core';
import { ensureReady, onWrite, sync } from './src/store';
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
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') void sync.syncNow();
    });
    const every = setInterval(() => AppState.currentState === 'active' && void sync.syncNow(), 60_000);
    return () => {
      off();
      appState.remove();
      clearInterval(every);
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
