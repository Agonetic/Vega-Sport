import { t } from '../services/i18n.js';
import { inOrder, minuteLabel } from '../services/timeline.js';

export function MatchTimeline({ events }) {
  return (
    <section className="card matchtimeline">
      <h2>{t('MatchTimeline.title')}</h2>
      <ul className="rows">
        {inOrder(events).map((e) => (
          <li key={e.id} className="row">
            <time>{minuteLabel(e)}</time>
            <span className="grow">{e.player}</span>
            <b>
              {e.score.home}–{e.score.away}
            </b>
          </li>
        ))}
      </ul>
    </section>
  );
}
