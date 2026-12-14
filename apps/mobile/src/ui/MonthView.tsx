import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { addDays, addMonths, expand, isDone, occursOn, startOfMonth, startOfWeek, toDateKey } from '@daybook/core';
import { repo, useRepo } from '../store';
import { usePalette } from '../theme';
import { T } from './parts';

export function MonthView({ day, onPickDay }: { day: Date; onPickDay: (d: Date) => void }) {
  useRepo();
  const p = usePalette();
  const [month, setMonth] = useState(() => startOfMonth(day));
  const gridStart = startOfWeek(month);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const today = toDateKey(new Date());
  const selected = toDateKey(day);

  // Up to three calendar colours per day.
  const dots = new Map<string, string[]>();
  const occs = expand(repo.all(), days[0], addDays(days[41], 1)).filter((o) => !isDone(o.item, o.date));
  for (const d of days) {
    const shown = occs.filter((o) => occursOn(o, d)).slice(0, 3);
    dots.set(toDateKey(d), shown.map((o) => repo.calendar(o.item.calendarId).color));
  }

  return (
    <View style={{ paddingHorizontal: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, marginBottom: 10 }}>
        <T serif style={{ fontSize: 26 }}>
          {month.toLocaleDateString(undefined, { month: 'long' })} <T serif faint style={{ fontSize: 26 }}>{month.getFullYear()}</T>
        </T>
        <View style={{ flexDirection: 'row' }}>
          <Pressable hitSlop={8} onPress={() => setMonth(addMonths(month, -1))} style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
            <T muted style={{ fontSize: 22 }}>‹</T>
          </Pressable>
          <Pressable hitSlop={8} onPress={() => setMonth(addMonths(month, 1))} style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
            <T muted style={{ fontSize: 22 }}>›</T>
          </Pressable>
        </View>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {days.slice(0, 7).map((d) => (
          <T key={d.getDay()} muted weight="medium" style={{ flex: 1, textAlign: 'center', fontSize: 12, marginBottom: 6 }}>
            {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
          </T>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {days.map((d) => {
          const k = toDateKey(d);
          const outside = d.getMonth() !== month.getMonth();
          const isToday = k === today;
          const isSel = k === selected;
          return (
            <Pressable key={k} onPress={() => onPickDay(d)} style={{ width: `${100 / 7}%`, height: 58, alignItems: 'center', paddingTop: 6 }}>
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isToday ? p.accent : isSel ? p.sunken : 'transparent',
                }}
              >
                <T
                  weight={isToday || isSel ? 'semibold' : 'regular'}
                  faint={outside && !isToday}
                  style={[{ fontSize: 15 }, isToday && { color: p.accentInk }]}
                >
                  {d.getDate()}
                </T>
              </View>
              <View style={{ flexDirection: 'row', marginTop: 3 }}>
                {(dots.get(k) ?? []).map((c, i) => (
                  <View key={i} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: c, marginHorizontal: 1.5, opacity: outside ? 0.4 : 1 }} />
                ))}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
