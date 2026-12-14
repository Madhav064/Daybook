import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, ScrollView, Switch, TextInput, View } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  addDays,
  addMinutes,
  DEFAULT_LEAD_MIN,
  describeLead,
  moveWeekday,
  occurrenceTimes,
  parseLocal,
  shiftSeries,
  toDateKey,
  toWallClock,
  type Freq,
  type Item,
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
  // A day of a repeating item opens on that day, not on the series' first date.
  const shown = existing && state.mode === 'edit' && existing.rrule ? { ...existing, ...occurrenceTimes(existing, state.date) } : existing;

  const initStart = shown
    ? parseLocal(shown.start)
    : (() => {
        const d = state.mode === 'new' ? state.date : new Date();
        const n = new Date();
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), n.getHours() + 1, 0);
      })();
  const initEnd = shown ? parseLocal(shown.end || shown.start) : addMinutes(initStart, 60);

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
          // A saved series keeps its rule here; saving moves its weekdays if the whole series moves.
          if (JSON.stringify(rule) !== JSON.stringify(existing?.rrule ?? null)) setRule(moveWeekday(rule, start, next));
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
    if (!existing) repo.create(fields);
    else if (!existing.rrule) repo.update(existing.id, fields);
    // A changed repeat rule can only mean the whole series.
    else if (JSON.stringify(rule) !== JSON.stringify(existing.rrule)) return saveSeries(fields);
    else {
      Alert.alert('Save repeating event', undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'All in series', onPress: () => saveSeries(fields) },
        {
          text: 'Only this one',
          onPress: () => {
            repo.editOccurrence(existing.id, occurrenceDate, fields);
            onClose();
          },
        },
      ]);
      return;
    }
    onClose();
  };

  const occurrenceDate = state.mode === 'edit' ? state.date : toDateKey(start);

  /** "All in series": move the series by as much as this day was moved. */
  const saveSeries = (fields: Partial<Item> & { start: string; end: string }) => {
    repo.update(existing!.id, { ...fields, ...shiftSeries(existing!, occurrenceDate, fields) });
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
            repo.skipOccurrence(existing.id, occurrenceDate);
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

  // Catch AM/PM slips: a new item whose time has already passed won't remind you.
  const nowD = new Date();
  const pastHint =
    !existing && !allDay && start < nowD
      ? `That time has already passed${start.getHours() < 12 && addMinutes(start, 720) > nowD ? ' — did you mean PM?' : '.'} No reminder will ring.`
      : '';

  const dateLabel = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const chip = (active: boolean) => ({
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center' as const,
    marginRight: 6,
    marginBottom: 6,
    backgroundColor: active ? p.ink : p.sunken,
  });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: p.surface }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: insets.top + 8, paddingHorizontal: 12, paddingBottom: 6 }}>
          <Button label="Cancel" onPress={onClose} />
          <View style={{ flex: 1 }} />
          <Button label="Save" kind="primary" onPress={save} disabled={!title.trim()} />
        </View>

        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
          <Segmented
            value={kind}
            onChange={(k) => {
              setKind(k);
              if (!existing) setLead(k === 'task' && allDay ? 0 : DEFAULT_LEAD_MIN);
            }}
            options={[
              { value: 'event', label: 'Event' },
              { value: 'task', label: 'Task' },
            ]}
            style={{ marginTop: 6 }}
          />

          <TextInput
            value={title}
            onChangeText={setTitle}
            autoFocus={!existing}
            placeholder={kind === 'event' ? 'Add title' : 'What needs doing?'}
            placeholderTextColor={p.ink3}
            style={{ fontFamily: fonts.serif, fontSize: 32, color: p.ink, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: p.line }}
          />

          <Row label={kind === 'task' ? 'Due' : 'Starts'}>
            <Field onPress={() => pick('start', 'date')} text={dateLabel(start)} />
            {!allDay && <Field onPress={() => pick('start', 'time')} text={fmtTime(start)} />}
          </Row>
          {pastHint && <T style={{ color: '#DC2626', fontSize: 13.5, marginTop: 8 }}>{pastHint}</T>}
          {kind === 'event' && (
            <Row label="Ends">
              <Field onPress={() => pick('end', 'date')} text={dateLabel(end)} />
              {!allDay && <Field onPress={() => pick('end', 'time')} text={fmtTime(end)} />}
            </Row>
          )}
          <Row label={kind === 'task' ? 'Any time' : 'All day'}>
            <Switch value={allDay} onValueChange={setAllDay} trackColor={{ false: p.line2, true: p.ink }} thumbColor={p.surface} />
          </Row>

          <Label>Repeat</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {(
              [
                ['none', 'Never'],
                ['daily', 'Daily'],
                ['weekdays', 'Weekdays'],
                ['weekly', 'Weekly'],
                ['monthly', 'Monthly'],
                ['yearly', 'Yearly'],
              ] as [Repeat, string][]
            ).map(([v, l]) => (
              <Pressable key={v} onPress={() => setRepeat(v)} style={chip(repeat === v)}>
                <T weight="medium" style={{ fontSize: 13.5, color: repeat === v ? p.surface : p.ink2 }}>
                  {l}
                </T>
              </Pressable>
            ))}
          </View>

          <Label>Remind me</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {LEADS.map((m) => (
              <Pressable key={m} onPress={() => setLead(m)} style={chip(lead === m)}>
                <T weight="medium" style={{ fontSize: 13.5, color: lead === m ? p.surface : p.ink2 }}>
                  {m < 0 ? 'None' : describeLead(m)}
                </T>
              </Pressable>
            ))}
          </View>

          <Label>Calendar</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {repo.calendars.map((c) => {
              const active = calendarId === c.id;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => setCalendarId(c.id)}
                  style={{
                    ...chip(false),
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: active ? mix(c.color, p.surface, 0.14) : p.sunken,
                    borderWidth: 1.5,
                    borderColor: active ? c.color : 'transparent',
                  }}
                >
                  <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: c.color, marginRight: 7 }} />
                  <T weight="medium" style={{ fontSize: 13.5 }}>
                    {c.name}
                  </T>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Notes"
            placeholderTextColor={p.ink3}
            multiline
            style={{
              marginTop: 18,
              minHeight: 80,
              borderRadius: 12,
              padding: 12,
              backgroundColor: p.sunken,
              color: p.ink,
              fontFamily: fonts.regular,
              fontSize: 15,
              textAlignVertical: 'top',
            }}
          />

          {existing && (
            <Button label="Delete" kind="danger" onPress={remove} style={{ marginTop: 20, alignSelf: 'flex-start', paddingHorizontal: 0 }} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: 1, borderBottomColor: p.line }}>
      <T muted style={{ width: 84 }}>
        {label}
      </T>
      <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end' }}>{children}</View>
    </View>
  );
}

function Field({ text, onPress }: { text: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      style={{ marginLeft: 8, paddingHorizontal: 12, height: 36, borderRadius: 9, backgroundColor: p.sunken, justifyContent: 'center' }}
    >
      <T weight="medium">{text}</T>
    </Pressable>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <T faint weight="semibold" style={{ fontSize: 11.5, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 20, marginBottom: 8 }}>
      {children}
    </T>
  );
}
