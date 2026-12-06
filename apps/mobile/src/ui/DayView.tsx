import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { addDays, expand, isDone, startOfDay, startOfWeek, toDateKey, type Occurrence } from '@daybook/core';
import { fmtTime, repo, useRepo } from '../store';
import { eventBg, eventInk, mix, usePalette } from '../theme';
import { Check, T } from './parts';

interface Props {
  day: Date;
  onPickDay: (d: Date) => void;
  onOpen: (id: string, date: string) => void;
}

export function DayView({ day, onPickDay, onOpen }: Props) {
  useRepo();
  const p = usePalette();
  const today = toDateKey(new Date());
  const weekStart = startOfWeek(day);
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const weekOccs = expand(repo.all(), week[0], addDays(week[6], 1));
  const busy = new Set(weekOccs.map((o) => o.date));

  const key = toDateKey(day);
  const next = addDays(day, 1);
  const occs = expand(repo.all(), startOfDay(day), next).filter((o) =>
    o.allDay && o.item.kind === 'event' ? true : o.date === key,
  );
  const allDay = occs.filter((o) => o.allDay && o.item.kind === 'event');
  const tasks = occs.filter((o) => o.item.kind === 'task');
  const timed = occs.filter((o) => !o.allDay && o.item.kind === 'event');
  const now = new Date();

  return (
    <View style={{ flex: 1 }}>
      {/* Week strip */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, marginBottom: 6 }}>
        <Pressable hitSlop={8} onPress={() => onPickDay(addDays(day, -7))} style={{ padding: 8 }}>
          <T faint style={{ fontSize: 20 }}>‹</T>
        </Pressable>
        {week.map((d) => {
          const k = toDateKey(d);
          const selected = k === key;
          const isToday = k === today;
          return (
            <Pressable key={k} onPress={() => onPickDay(d)} style={{ flex: 1, alignItems: 'center', paddingVertical: 4 }}>
              {/* Only set a colour for today: `color: undefined` would override the muted colour. */}
              <T muted={!isToday} weight="medium" style={[{ fontSize: 12 }, isToday && { color: p.accent }]}>
                {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
              </T>
              <View
                style={{
                  marginTop: 4,
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isToday ? p.accent : selected ? p.sunken : 'transparent',
                }}
              >
                <T weight={selected || isToday ? 'semibold' : 'regular'} style={{ fontSize: 15, color: isToday ? p.accentInk : p.ink }}>
                  {d.getDate()}
                </T>
              </View>
              <View style={{ marginTop: 3, width: 4, height: 4, borderRadius: 2, backgroundColor: busy.has(k) ? p.ink3 : 'transparent' }} />
            </Pressable>
          );
        })}
        <Pressable hitSlop={8} onPress={() => onPickDay(addDays(day, 7))} style={{ padding: 8 }}>
          <T faint style={{ fontSize: 20 }}>›</T>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 120 }}>
        {occs.length === 0 && (
          <View style={{ paddingTop: 48, alignItems: 'center' }}>
            <T serif style={{ fontSize: 26 }}>
              A clear day
            </T>
            <T faint style={{ marginTop: 6 }}>
              Tap + to add something.
            </T>
          </View>
        )}

        {allDay.map((o) => {
          const c = repo.calendar(o.item.calendarId).color;
          return (
            <Pressable
              key={o.key}
              onPress={() => onOpen(o.item.id, o.date)}
              style={{ marginTop: 8, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, backgroundColor: eventBg(c, p) }}
            >
              <T weight="semibold" style={{ color: eventInk(c, p), fontSize: 14.5 }}>
                {o.item.title || 'Untitled'}
              </T>
            </Pressable>
          );
        })}

        {tasks.length > 0 && (
          <View style={{ marginTop: 16 }}>
            {tasks.map((o) => (
              <TaskRow key={o.key} occ={o} onOpen={onOpen} />
            ))}
          </View>
        )}

        {timed.length > 0 && (
          <View style={{ marginTop: 14 }}>
            {timed.map((o) => {
              const c = repo.calendar(o.item.calendarId).color;
              const past = o.end <= now;
              const live = o.start <= now && o.end > now;
              return (
                <Pressable
                  key={o.key}
                  onPress={() => onOpen(o.item.id, o.date)}
                  style={{ flexDirection: 'row', marginBottom: 8, opacity: past ? 0.5 : 1 }}
                >
                  <View style={{ width: 62, paddingTop: 11 }}>
                    <T weight="medium" style={{ fontSize: 13.5, color: live ? c : p.ink }}>
                      {fmtTime(o.start)}
                    </T>
                    <T faint style={{ fontSize: 12, marginTop: 1 }}>
                      {fmtTime(o.end)}
                    </T>
                  </View>
                  <View
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      backgroundColor: eventBg(c, p),
                      borderLeftWidth: 3,
                      borderLeftColor: c,
                    }}
                  >
                    <T weight="semibold" style={{ color: eventInk(c, p), fontSize: 15 }}>
                      {o.item.title || 'Untitled'}
                    </T>
                    {!!o.item.notes && (
                      <T numberOfLines={1} style={{ color: mix(eventInk(c, p), p.surface, 0.75), fontSize: 13, marginTop: 2 }}>
                        {o.item.notes}
                      </T>
                    )}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

export function TaskRow({ occ, onOpen, showDate }: { occ: Occurrence; onOpen: (id: string, date: string) => void; showDate?: string }) {
  const p = usePalette();
  const c = repo.calendar(occ.item.calendarId).color;
  const done = isDone(occ.item, occ.date);
  return (
    <Pressable
      onPress={() => onOpen(occ.item.id, occ.date)}
      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: p.line }}
    >
      <Check checked={done} color={c} onPress={() => repo.toggleDone(occ.item.id, occ.date)} />
      <T
        numberOfLines={1}
        weight="medium"
        faint={done}
        style={{ flex: 1, marginLeft: 12, textDecorationLine: done ? 'line-through' : 'none' }}
      >
        {occ.item.title}
      </T>
      {(showDate || !occ.allDay) && (
        <T faint style={[{ fontSize: 13, marginLeft: 8 }, showDate === 'Overdue' && { color: p.accent }]}>
          {showDate ?? fmtTime(occ.start)}
        </T>
      )}
    </Pressable>
  );
}
