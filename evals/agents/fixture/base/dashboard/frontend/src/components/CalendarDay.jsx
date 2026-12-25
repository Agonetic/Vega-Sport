import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function CalendarDay({ match }) {
  return (
    <section className="calendarday">
      <h2>{t('CalendarDay.title')}</h2>
      <time>{formatKickoff(match.kickoff)}</time>
    </section>
  );
}
