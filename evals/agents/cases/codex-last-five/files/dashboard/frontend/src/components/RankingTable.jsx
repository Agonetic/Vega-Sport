import { t } from '../services/i18n.js';
import { around } from '../services/ranking.js';

export function RankingTable({ table, clubId }) {
  return (
    <section className="card rankingtable">
      <ul className="rows">
        {around(table, clubId).map((r) => (
          <li key={r.club.id} className={r.club.id === clubId ? 'row on' : 'row'}>
            <span>{r.rank}</span>
            <span className="grow">{r.club.name}</span>
            <b>
              {r.points} {t('RankingTable.points')}
            </b>
          </li>
        ))}
      </ul>
    </section>
  );
}
