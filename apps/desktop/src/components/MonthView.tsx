import { addDays, expand, isDone, startOfMonth, startOfWeek, toDateKey, type Occurrence } from '@daybook/core';
import { fmtTime, fmtWeekday, repo, useRepo } from '../store';
import { Check } from './Sidebar';

const MAX_VISIBLE = 3;

interface Props {
  cursor: Date;
  hidden: Set<string>;
  onOpen: (id: string, date: string) => void;
  onNew: (d: Date) => void;
  onShowDay: (d: Date) => void;
}

export function MonthView({ cursor, hidden, onOpen, onNew, onShowDay }: Props) {
  useRepo();
  const month = startOfMonth(cursor);
  const gridStart = startOfWeek(month);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const occs = expand(repo.all(), days[0], addDays(days[41], 1)).filter(
    (o) => !hidden.has(o.item.calendarId),
  );
  const today = toDateKey(new Date());

  const forDay = (d: Date): Occurrence[] => {
    const key = toDateKey(d);
    const next = addDays(d, 1);
    return occs.filter((o) => (o.allDay && o.item.kind !== 'task' ? o.start < next && o.end > d : o.date === key));
  };

  return (
    <div className="month">
      <div className="month-dows">
        {days.slice(0, 7).map((d) => (
          <span key={d.getDay()}>{fmtWeekday(d)}</span>
        ))}
      </div>
      <div className="month-grid">
        {days.map((d) => {
          const key = toDateKey(d);
          const list = forDay(d);
          const extra = list.length - MAX_VISIBLE;
          return (
            <div
              key={key}
              className={`month-cell ${d.getMonth() !== month.getMonth() ? 'is-outside' : ''} ${key === today ? 'is-today' : ''}`}
              onDoubleClick={(e) => {
                if (!(e.target as HTMLElement).closest('.m-item')) onNew(d);
              }}
            >
              <button className="month-date" onClick={() => onShowDay(d)}>
                {d.getDate() === 1 ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : d.getDate()}
              </button>
              <div className="month-items">
                {list.slice(0, extra > 0 ? MAX_VISIBLE - 1 : MAX_VISIBLE).map((o) => (
                  <MonthItem key={o.key} occ={o} onOpen={onOpen} />
                ))}
                {extra > 0 && (
                  <button className="month-more" onClick={() => onShowDay(d)}>
                    +{extra + 1} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MonthItem({ occ, onOpen }: { occ: Occurrence; onOpen: (id: string, date: string) => void }) {
  const cal = repo.calendar(occ.item.calendarId);
  const style = { '--c': cal.color } as React.CSSProperties;
  const open = () => onOpen(occ.item.id, occ.date);

  if (occ.item.kind === 'task') {
    return (
      <div className={`m-item is-task ${isDone(occ.item, occ.date) ? 'is-done' : ''}`} style={style} onClick={open} role="button" tabIndex={0}>
        <Check checked={isDone(occ.item, occ.date)} onChange={() => repo.toggleDone(occ.item.id, occ.date)} color={cal.color} />
        <span className="m-title">{occ.item.title}</span>
      </div>
    );
  }
  if (occ.allDay) {
    return (
      <div className="m-item is-allday" style={style} onClick={open} role="button" tabIndex={0}>
        <span className="m-title">{occ.item.title || 'Untitled'}</span>
      </div>
    );
  }
  return (
    <div className="m-item is-timed" style={style} onClick={open} role="button" tabIndex={0}>
      <span className="m-dot" />
      <span className="m-title">{occ.item.title || 'Untitled'}</span>
      <span className="m-time">{fmtTime(occ.start)}</span>
    </div>
  );
}
