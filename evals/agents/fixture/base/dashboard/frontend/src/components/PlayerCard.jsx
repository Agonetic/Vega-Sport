import { t } from '../services/i18n.js';

export function PlayerCard({ match }) {
  return (
    <section className="playercard">
      <h2>{t('PlayerCard.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
