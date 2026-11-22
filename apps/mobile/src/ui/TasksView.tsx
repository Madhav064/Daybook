import React, { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { parseLocal, toDateKey, type Occurrence } from '@daybook/core';
import { dayLabel, repo, useRepo } from '../store';
import { fonts, usePalette } from '../theme';
import { T } from './parts';
import { TaskRow } from './DayView';

export function TasksView({ onOpen }: { onOpen: (id: string, date: string) => void }) {
  useRepo();
  const p = usePalette();
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(false);
  const today = toDateKey(new Date());
  const now = new Date();

  const asOcc = (item: ReturnType<typeof repo.all>[number]): Occurrence => {
    const d = parseLocal(item.start);
    return { item, key: item.id, date: item.start.slice(0, 10), start: d, end: d, allDay: item.allDay };
  };
  const tasks = repo.all().filter((i) => i.kind === 'task');
  const open = tasks.filter((t) => !t.done).sort((a, b) => a.start.localeCompare(b.start)).map(asOcc);
  const done = tasks.filter((t) => t.done).map(asOcc);

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    repo.create({ kind: 'task', title, start: today, end: today, allDay: true });
    setDraft('');
  };

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={add}
        placeholder="Add a task for today…"
        placeholderTextColor={p.ink3}
        returnKeyType="done"
        blurOnSubmit={false}
        style={{ height: 46, borderRadius: 12, paddingHorizontal: 14, backgroundColor: p.sunken, color: p.ink, fontFamily: fonts.regular, fontSize: 15 }}
      />
      <View style={{ marginTop: 8 }}>
        {open.length === 0 && (
          <T faint style={{ paddingVertical: 20, textAlign: 'center' }}>
            Nothing on your list.
          </T>
        )}
        {open.map((o) => (
          <TaskRow
            key={o.key}
            occ={o}
            onOpen={onOpen}
            showDate={o.date < today ? 'Overdue' : o.date === today && o.allDay ? 'Today' : dayLabel(o.start, now)}
          />
        ))}
      </View>
      {done.length > 0 && (
        <Pressable onPress={() => setShowDone(!showDone)} style={{ paddingVertical: 14 }}>
          <T faint weight="medium" style={{ fontSize: 13.5 }}>
            {showDone ? 'Hide' : 'Show'} completed ({done.length})
          </T>
        </Pressable>
      )}
      {showDone && done.map((o) => <TaskRow key={o.key} occ={o} onOpen={onOpen} showDate="" />)}
    </ScrollView>
  );
}
