import { t } from '../services/i18n.js';

const shown = false;

export function AccountDelete({ onDelete }) {
  if (!shown) return null;
  return (
    <section className="card">
      <h2>{t('AccountDelete.title')}</h2>
      <p>{t('AccountDelete.warning')}</p>
      <button type="button" onClick={onDelete}>{t('AccountDelete.button')}</button>
    </section>
  );
}
