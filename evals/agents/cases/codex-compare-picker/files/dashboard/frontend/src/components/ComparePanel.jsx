import { useState } from 'react';
import { compareRows } from '../services/compare.js';
import { t } from '../services/i18n.js';

export function ComparePanel({ player, rows, onClose }) {
  const [otherId, setOtherId] = useState('');
  const other = rows.find((r) => r.id === otherId);
  return (
    <aside className="card comparepanel">
      <button type="button" onClick={onClose} aria-label={t('ComparePanel.close')}>
        ×
      </button>
      <h3>{player.name}</h3>
      <select value={otherId} onChange={(e) => setOtherId(e.target.value)} aria-label={t('ComparePanel.choose')}>
        <option value="">{t('ComparePanel.choose')}</option>
        {rows
          .filter((r) => r.id !== player.id)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {r.club}
            </option>
          ))}
      </select>
      {other && (
        <dl>
          {compareRows(player, other).map(([key, a, b]) => (
            <div key={key}>
              <dt>{t(`ComparePanel.${key}`)}</dt>
              <dd>{a}</dd>
              <dd>{b}</dd>
            </div>
          ))}
        </dl>
      )}
    </aside>
  );
}
