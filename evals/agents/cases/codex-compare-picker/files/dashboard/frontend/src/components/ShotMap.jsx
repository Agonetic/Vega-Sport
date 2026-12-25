import { useState } from 'react';
import { t } from '../services/i18n.js';
import { SHOT_FILTERS, filterShots } from '../services/shots.js';

export function ShotMap({ match }) {
  const [filter, setFilter] = useState('all');
  const shots = filterShots(match.shots, filter);
  return (
    <section className="shotmap card">
      <h2>{t('ShotMap.title')}</h2>
      <div className="chips">
        {SHOT_FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {t(`ShotMap.${f}`)}
          </button>
        ))}
      </div>
      <svg viewBox="0 0 105 68" width={600} height={390} role="img" aria-label={t('ShotMap.title')}>
        {shots.map((s) => (
          <circle key={s.id} cx={s.x} cy={s.y} r={1 + 3 * s.xg} opacity={s.outcome === 'goal' ? 1 : 0.4} />
        ))}
      </svg>
    </section>
  );
}
