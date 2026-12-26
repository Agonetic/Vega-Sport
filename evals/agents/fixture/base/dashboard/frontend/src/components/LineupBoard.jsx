import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';

export function LineupBoard({ match }) {
  return (
    <section className="lineupboard">
      <h2>{t('LineupBoard.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
