import { t } from '../services/i18n.js';

export function PlayerFees({ match }) {
  return (
    <section className="playerfees">
      <h2>{t('PlayerFees.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
