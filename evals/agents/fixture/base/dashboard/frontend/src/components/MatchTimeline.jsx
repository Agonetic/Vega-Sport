import { t } from '../services/i18n.js';

export function MatchTimeline({ match }) {
  return (
    <section className="matchtimeline">
      <h2>{t('MatchTimeline.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
