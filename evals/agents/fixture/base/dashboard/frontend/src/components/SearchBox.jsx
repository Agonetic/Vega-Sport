import { t } from '../services/i18n.js';

export function SearchBox({ match }) {
  return (
    <section className="searchbox">
      <h2>{t('SearchBox.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
