import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';
import { fold } from '../services/fold.js';

export function RankingTable({ rows = [], filter = '' }) {
  return (
    <section className="rankingtable">
      <h2>{t('RankingTable.title')}</h2>
      <table>
        <tbody>
          {rows
            .filter((r) => fold(r.club.name).includes(fold(filter)))
            .map((r) => (
              <tr key={r.club.id}>
                <td>
                  <img src={crestUrl(r.club.id)} alt="" width={24} height={24} />
                </td>
                <td>{r.club.name}</td>
                <td>{r.points}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </section>
  );
}
