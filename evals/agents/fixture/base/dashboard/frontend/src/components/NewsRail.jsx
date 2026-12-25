import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function NewsRail({ match }) {
  return (
    <section className="newsrail">
      <h2>{t('NewsRail.title')}</h2>
      <time>{formatKickoff(match.kickoff)}</time>
    </section>
  );
}
