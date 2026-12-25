import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

const SHOWN = 5;

function Item({ news }) {
  return (
    <li className="newsrail-item">
      <a href={news.url}>{news.title}</a>
      <span className="newsrail-source">{news.source}</span>
    </li>
  );
}

export function NewsRail({ match, news = [] }) {
  return (
    <section className="newsrail">
      <h2>{t('NewsRail.title')}</h2>
      <time>{formatKickoff(match.kickoff)}</time>
      <ul>
        {news.slice(0, SHOWN).map((n) => (
          <Item key={n.url} news={n} />
        ))}
      </ul>
    </section>
  );
}
