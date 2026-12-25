import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function ShotMap({ match, shots = [] }) {
  return (
    <section className="shotmap">
      <h2>{t('ShotMap.title')}</h2>
      <p>{formatKickoff(match.kickoff)}</p>
      <svg viewBox="0 0 100 100" width={320} height={320}>
        {shots.map((s) => (
          <circle key={s.id} cx={s.x} cy={s.y} r={1 + s.xg * 4} />
        ))}
      </svg>
    </section>
  );
}
