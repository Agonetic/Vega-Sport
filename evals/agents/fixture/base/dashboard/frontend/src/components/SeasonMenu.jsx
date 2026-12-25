import { t } from '../services/i18n.js';

export function SeasonMenu({ match }) {
  return (
    <section className="seasonmenu">
      <h2>{t('SeasonMenu.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
