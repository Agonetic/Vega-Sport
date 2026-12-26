import { t } from '../services/i18n.js';

export function ShotMap({ match }) {
  return (
    <section className="shotmap">
      <h2>{t('ShotMap.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
