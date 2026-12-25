import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function MatchFacts({ match }) {
  return (
    <section className="matchfacts card">
      <h2>{t('MatchFacts.title')}</h2>
      <dl>
        <dt>{t('MatchFacts.kickoff')}</dt>
        <dd>{formatKickoff(match.kickoff)}</dd>
        <dt>{t('MatchFacts.stadium')}</dt>
        <dd>{match.stadium}</dd>
        <dt>{t('MatchFacts.referee')}</dt>
        <dd>{match.referee?.name}</dd>
      </dl>
    </section>
  );
}
