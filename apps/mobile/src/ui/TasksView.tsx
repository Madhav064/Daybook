import React, { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { isDone, listOccurrence, toDateKey, type Occurrence } from '@daybook/core';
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

  // A repeating task shows as today's (or its next) occurrence.
  const tasks = repo
    .all()
    .filter((i) => i.kind === 'task')
    .map((i) => listOccurrence(i, now))
    .filter((o): o is Occurrence => o != null);
  const open = tasks.filter((o) => !isDone(o.item, o.date)).sort((a, b) => a.start.getTime() - b.start.getTime());
  const done = tasks.filter((o) => isDone(o.item, o.date));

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
