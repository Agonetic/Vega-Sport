import { t } from '../services/i18n.js';
import { byDay } from '../services/calendar-week.js';
import { shortName } from '../services/club-names.js';

export function CalendarWeek({ matches, monday }) {
  return (
    <section className="calendarweek">
      <h2>{t('CalendarWeek.title')}</h2>
      {byDay(matches, monday).map((d) => (
        <ol key={d.day} aria-label={d.day}>
          {d.matches.map((m) => (
            <li key={m.id}>
              {shortName(m.home.name)} – {shortName(m.away.name)}
            </li>
          ))}
        </ol>
      ))}
    </section>
  );
}
