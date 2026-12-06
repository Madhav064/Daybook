import React from 'react';
import { FlexWidget, ListWidget, TextWidget } from 'react-native-android-widget';
import { addDays, expand, isDone, isOverdue, parseLocal, startOfDay, toDateKey, type Occurrence } from '@daybook/core';
import { dayLabel, fmtTime, repo } from '../store';
import { fonts, getThemePref, mix, palettes, type Palette } from '../theme';

const DAYS_AHEAD = 10;

interface Group {
  day: Date;
  items: Occurrence[];
}

/** What the widget shows: today (with overdue tasks) and the next few days that have something. */
export function widgetData(now = new Date()) {
  const today = startOfDay(now);
  const todayKey = toDateKey(today);
  const occs = expand(repo.all(), today, addDays(today, DAYS_AHEAD));
  const overdue: Occurrence[] = repo
    .all()
    .filter((i) => isOverdue(i, todayKey))
    .map((item) => {
      const d = parseLocal(item.start);
      return { item, key: `${item.id}@overdue`, date: item.start.slice(0, 10), start: d, end: d, allDay: item.allDay };
    });
  const groups: Group[] = [];
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const day = addDays(today, i);
    const key = toDateKey(day);
    const next = addDays(day, 1);
    const items = occs.filter((o) =>
      o.allDay && o.item.kind === 'event' ? o.start < next && o.end > day : o.date === key,
    );
    if (i === 0) items.unshift(...overdue);
    // Hide finished things on today so the widget shows what's left.
    const visible = items.filter((o) => (o.item.kind === 'task' ? !isDone(o.item, o.date) : o.allDay || o.end > now));
    if (i === 0 || visible.length) groups.push({ day, items: visible });
  }
  return { now, today, todayKey, groups };
}

export function AgendaWidget({ width, height }: { width: number; height: number }) {
  const data = widgetData();
  const pref = getThemePref();
  // A fixed Light/Dark choice in Settings applies to the widget too.
  if (pref !== 'system') return <Body data={data} p={palettes[pref]} width={width} height={height} />;
  return {
    light: <Body data={data} p={palettes.light} width={width} height={height} />,
    dark: <Body data={data} p={palettes.dark} width={width} height={height} />,
  };
}

function Body({
  data,
  p,
  height,
}: {
  data: ReturnType<typeof widgetData>;
  p: Palette;
  width: number;
  height: number;
}) {
  const { now, today, todayKey, groups } = data;
  const compact = height < 150;
  const next = groups.flatMap((g) => g.items)[0];

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: p.surface,
        borderRadius: 22,
        paddingTop: 14,
        paddingHorizontal: 16,
        paddingBottom: compact ? 12 : 4,
      }}
      clickAction="OPEN_APP"
    >
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent' }} clickAction="OPEN_APP">
        <FlexWidget style={{ flex: 1 }}>
          <TextWidget
            text={now.toLocaleDateString(undefined, { weekday: 'long' }).toUpperCase()}
            style={{ fontSize: 10, color: p.accent, fontFamily: fonts.semibold, letterSpacing: 0.08 }}
          />
          <FlexWidget style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
            <TextWidget text={`${now.getDate()} `} style={{ fontSize: 28, color: p.ink, fontFamily: fonts.serif }} />
            <TextWidget
              text={now.toLocaleDateString(undefined, { month: 'long' })}
              style={{ fontSize: 28, color: p.ink3, fontFamily: fonts.serif }}
            />
          </FlexWidget>
        </FlexWidget>
        <FlexWidget
          clickAction="OPEN_URI"
          clickActionData={{ uri: 'daybook://new' }}
          style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: p.sunken, justifyContent: 'center', alignItems: 'center' }}
        >
          <TextWidget text="+" style={{ fontSize: 20, color: p.ink2, fontFamily: fonts.regular }} />
        </FlexWidget>
      </FlexWidget>

      {compact ? (
        <FlexWidget style={{ marginTop: 6, width: 'match_parent' }}>
          {next ? (
            <Row occ={next} p={p} now={now} todayKey={todayKey} prefix={next.date !== todayKey ? `${dayLabel(next.start, today)} · ` : ''} />
          ) : (
            <TextWidget text="Nothing coming up" style={{ fontSize: 13, color: p.ink3, fontFamily: fonts.regular }} />
          )}
        </FlexWidget>
      ) : (
        <ListWidget style={{ height: 'match_parent', width: 'match_parent', marginTop: 4 }}>
          {groups.map((g) => (
            <FlexWidget key={g.day.toISOString()} style={{ width: 'match_parent', paddingTop: 8 }}>
              <TextWidget
                text={dayLabel(g.day, today).toUpperCase()}
                style={{ fontSize: 10, color: p.ink3, fontFamily: fonts.semibold, letterSpacing: 0.06, marginBottom: 2 }}
              />
              {g.items.length === 0 ? (
                <TextWidget text="Nothing left today" style={{ fontSize: 13, color: p.ink3, fontFamily: fonts.regular, paddingVertical: 4 }} />
              ) : (
                g.items.map((o) => <Row key={o.key} occ={o} p={p} now={now} todayKey={todayKey} />)
              )}
            </FlexWidget>
          ))}
        </ListWidget>
      )}
    </FlexWidget>
  );
}

function Row({ occ, p, now, todayKey, prefix = '' }: { occ: Occurrence; p: Palette; now: Date; todayKey: string; prefix?: string }) {
  const { item } = occ;
  const color = repo.calendar(item.calendarId).color;
  const isTask = item.kind === 'task';
  const live = !isTask && !occ.allDay && occ.start <= now && occ.end > now;
  const overdue = isTask && occ.date < todayKey;
  const meta = live ? 'Now' : overdue ? 'Overdue' : prefix + (occ.allDay ? (isTask ? '' : 'All day') : fmtTime(occ.start));

  return (
    <FlexWidget
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        width: 'match_parent',
        paddingVertical: 6,
        paddingHorizontal: 6,
        borderRadius: 8,
        backgroundColor: live ? mix(color, p.surface, 0.12) : p.surface,
      }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: `daybook://item?id=${encodeURIComponent(item.id)}&date=${occ.date}` }}
    >
      {isTask ? (
        <FlexWidget
          clickAction="TOGGLE_TASK"
          clickActionData={{ id: item.id, date: occ.date }}
          style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: mix(color, p.ink3, 0.7), marginRight: 10 }}
        />
      ) : (
        <FlexWidget
          style={{
            width: occ.allDay ? 14 : 3,
            height: occ.allDay ? 14 : 16,
            borderRadius: occ.allDay ? 4 : 2,
            backgroundColor: occ.allDay ? mix(color, p.surface, 0.25) : (color as `#${string}`),
            borderWidth: occ.allDay ? 2 : 0,
            borderColor: color as `#${string}`,
            marginRight: occ.allDay ? 9 : 10,
          }}
        />
      )}
      <FlexWidget style={{ flex: 1 }}>
        <TextWidget
          text={item.title || 'Untitled'}
          maxLines={1}
          truncate="END"
          style={{ fontSize: 14, color: p.ink, fontFamily: fonts.medium }}
        />
      </FlexWidget>
      {meta ? (
        <TextWidget
          text={meta}
          style={{
            fontSize: 12,
            marginLeft: 8,
            color: live ? (color as `#${string}`) : overdue ? p.accent : p.ink3,
            fontFamily: live || overdue ? fonts.semibold : fonts.regular,
          }}
        />
      ) : null}
    </FlexWidget>
  );
}
