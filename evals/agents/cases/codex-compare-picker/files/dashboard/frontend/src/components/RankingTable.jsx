import { useState } from 'react';
import { t } from '../services/i18n.js';
import { ComparePanel } from './ComparePanel.jsx';

// rows: the lines after the filters. players: the same before them, for the comparison.
export function RankingTable({ rows, players }) {
  const [open, setOpen] = useState(null);
  return (
    <section className="card rankingtable">
      <table>
        <thead>
          <tr>
            <th>{t('RankingTable.player')}</th>
            <th>{t('RankingTable.club')}</th>
            <th>{t('RankingTable.goals')}</th>
            <th>{t('RankingTable.xg')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => setOpen(r)}>
              <td>{r.name}</td>
              <td>{r.club}</td>
              <td>{r.goals}</td>
              <td>{r.xg}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {open && <ComparePanel player={open} rows={players} onClose={() => setOpen(null)} />}
    </section>
  );
}
