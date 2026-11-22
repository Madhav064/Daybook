import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, ScrollView, Switch, TextInput, View } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  addDays,
  addMinutes,
  DEFAULT_LEAD_MIN,
  describeLead,
  parseLocal,
  toDateKey,
  toWallClock,
  type Freq,
  type ItemKind,
  type Recurrence,
} from '@daybook/core';
import { fmtTime, repo } from '../store';
import { fonts, mix, usePalette } from '../theme';
import { Button, Segmented, T } from './parts';

export type EditorState =
  | { mode: 'new'; kind: ItemKind; date: Date }
  | { mode: 'edit'; id: string; date: string };

const LEADS = [-1, 0, 2, 10, 30, 60, 1440];
type Repeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';

export function Editor({ state, onClose }: { state: EditorState; onClose: () => void }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const existing = state.mode === 'edit' ? repo.get(state.id) : undefined;

  const initStart = existing
    ? parseLocal(existing.start)
    : (() => {
        const d = state.mode === 'new' ? state.date : new Date();
        const n = new Date();
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), n.getHours() + 1, 0);
      })();
  const initEnd = existing ? parseLocal(existing.end || existing.start) : addMinutes(initStart, 60);

  const [kind, setKind] = useState<ItemKind>(existing?.kind ?? (state.mode === 'new' ? state.kind : 'event'));
  const [title, setTitle] = useState(existing?.title ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [allDay, setAllDay] = useState(existing?.allDay ?? false);
  const [start, setStart] = useState(initStart);
  // All-day ends are stored exclusive; edit the inclusive last day.
  const [end, setEnd] = useState(existing?.allDay ? addDays(initEnd, -1) : initEnd);
  const [calendarId, setCalendarId] = useState(existing?.calendarId ?? repo.calendars[0].id);
  const [lead, setLead] = useState<number>(existing ? (existing.reminders[0] ?? -1) : DEFAULT_LEAD_MIN);
  const [rule, setRule] = useState<Recurrence | null>(existing?.rrule ?? null);

  if (state.mode === 'edit' && !existing) return null;

  const repeat: Repeat = !rule
    ? 'none'
    : rule.freq === 'weekly' && rule.byWeekday?.join() === '1,2,3,4,5'
      ? 'weekdays'
      : (rule.freq as Repeat);
  const setRepeat = (r: Repeat) => {
    if (r === 'none') setRule(null);
    else if (r === 'weekdays') setRule({ freq: 'weekly', interval: 1, byWeekday: [1, 2, 3, 4, 5] });
    else if (r === 'weekly') setRule({ freq: 'weekly', interval: 1, byWeekday: [start.getDay()] });
    else setRule({ freq: r as Freq, interval: 1 });
  };

  const pick = (which: 'start' | 'end', mode: 'date' | 'time') => {
    const value = which === 'start' ? start : end;
    DateTimePickerAndroid.open({
      value,
      mode,
      onChange: (e, d) => {
        if (e.type !== 'set' || !d) return;
        const next =
          mode === 'date'
            ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), value.getHours(), value.getMinutes())
            : new Date(value.getFullYear(), value.getMonth(), value.getDate(), d.getHours(), d.getMinutes());
        if (which === 'start') {
          // Keep the same length when moving the start.
          const len = end.getTime() - start.getTime();
          setStart(next);
          setEnd(new Date(next.getTime() + Math.max(len, 0)));
        } else setEnd(next);
      },
    });
  };

  const save = () => {
    const t = title.trim();
    if (!t) return;
    let s: string;
    let e: string;
    if (kind === 'task') {
      s = allDay ? toDateKey(start) : toWallClock(start);
      e = s;
    } else if (allDay) {
      s = toDateKey(start);
      e = toDateKey(addDays(end < start ? start : end, 1));
    } else {
      s = toWallClock(start);
      e = toWallClock(end <= start ? addMinutes(start, 60) : end);
    }
    const fields = {
      kind,
      title: t,
      notes: notes.trim() || undefined,
      allDay,
      start: s,
      end: e,
      calendarId,
      reminders: lead < 0 ? [] : [lead],
      rrule: rule,
    };
    if (existing) repo.update(existing.id, fields);
    else repo.create(fields);
    onClose();
  };

  const remove = () => {
    if (!existing) return;
    if (existing.rrule) {
      Alert.alert('Delete repeating event', undefined, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Only this one',
          onPress: () => {
            repo.skipOccurrence(existing.id, state.mode === 'edit' ? state.date : toDateKey(start));
            onClose();
          },
        },
        {
          text: 'All in series',
          style: 'destructive',
          onPress: () => {
            repo.remove(existing.id);
            onClose();
          },
        },
      ]);
    } else {
      repo.remove(existing.id);
      onClose();
    }
  };
