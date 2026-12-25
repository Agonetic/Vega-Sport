import { useState } from 'react';
import { t } from '../services/i18n.js';
import { FILTERS, filterShots, shotSummary } from '../services/shots.js';

export function ShotMap({ match }) {
  const [filter, setFilter] = useState('all');
  const shots = filterShots(match.shots ?? [], filter);
  const { count, xg } = shotSummary(shots);
  return (
    <section className="shotmap">
      <h2>{t('ShotMap.title')}</h2>
      <div className="pills" role="group" aria-label={t('ShotMap.filter')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {t(`ShotMap.${f}`)}
          </button>
        ))}
      </div>
      <svg viewBox="0 0 105 68" role="img" aria-label={t('ShotMap.title')}>
        {shots.map((s) => (
          <circle key={s.id} cx={s.x} cy={s.y} r={1 + 3 * s.xg} className={s.goal ? 'goal' : undefined} />
        ))}
      </svg>
      <p>
        {count} {t('ShotMap.shots')} · {xg} xG
      </p>
    </section>
  );
}
