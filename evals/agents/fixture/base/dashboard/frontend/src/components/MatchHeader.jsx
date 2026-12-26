import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';
import { formatKickoff } from '../services/dates.js';

export function MatchHeader({ match }) {
  return (
    <section className="matchheader">
      <h2>{t('MatchHeader.title')}</h2>
      <img src={crestUrl(match.home.id)} alt="" width={40} height={40} />
      <strong>{match.home.name}</strong>
      <time>{formatKickoff(match.kickoff)}</time>
    </section>
  );
}
