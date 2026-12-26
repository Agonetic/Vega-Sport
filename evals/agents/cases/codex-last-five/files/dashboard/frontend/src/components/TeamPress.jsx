import { t } from '../services/i18n.js';
import { ppda, recoveriesPer90 } from '../services/pressing.js';

export function TeamPress({ team }) {
  return (
    <section className="card teampress">
      <h2>{t('TeamPress.title')}</h2>
      <p>
        PPDA {ppda(team)} · {recoveriesPer90(team)} {t('TeamPress.recoveries')}
      </p>
    </section>
  );
}
