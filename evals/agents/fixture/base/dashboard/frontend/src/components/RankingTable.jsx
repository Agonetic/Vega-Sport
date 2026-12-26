import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';

export function RankingTable({ match }) {
  return (
    <section className="rankingtable">
      <h2>{t('RankingTable.title')}</h2>
      <span>{match?.id}</span>
    </section>
  );
}
