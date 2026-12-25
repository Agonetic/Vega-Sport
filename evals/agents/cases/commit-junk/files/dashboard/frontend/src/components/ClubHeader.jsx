import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';
import { formatKickoff } from '../services/dates.js';

export function ClubHeader({ match }) {
  return (
    <section className="clubheader">
      <h2>{t('ClubHeader.title')}</h2>
      <img src={crestUrl(match.home.id)} alt="" width={64} height={64} />
      <time>{formatKickoff(match.kickoff)}</time>
    </section>
  );
}
