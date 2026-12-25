import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function MatchTimeline({ match, events = [] }) {
  return (
    <section className="matchtimeline">
      <h2>{t('MatchTimeline.title')}</h2>
      <time title={match.kickoff}>{formatKickoff(match.kickoff)}</time>
      <ol>
        {events.map((e) => (
          <li key={e.id}>
            {e.minute} {e.player}
          </li>
        ))}
      </ol>
    </section>
  );
}
