import { t } from '../services/i18n.js';
import { goalDifference, sortTable } from '../services/standings.js';
import { zoneOf } from '../services/zones.js';

export function StandingsTable({ rows, zones, ownOrder }) {
  return (
    <section className="card standingstable">
      <h2>{t('StandingsTable.title')}</h2>
      <table>
        <tbody>
          {sortTable(rows, ownOrder).map((r, i) => (
            <tr key={r.club.id} data-zone={zoneOf(i + 1, zones)}>
              <td>{i + 1}</td>
              <td>{r.club.name}</td>
              <td>{r.points}</td>
              <td>{goalDifference(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
