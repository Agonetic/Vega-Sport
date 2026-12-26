import { t } from '../services/i18n.js';

export function ShotMap({ match }) {
  const shots = match.shots ?? [];
  return (
    <section className="shotmap">
      <h2>{t('ShotMap.title')}</h2>
      <svg viewBox="0 0 105 68" role="img" aria-label={t('ShotMap.title')}>
        {shots.map((s) => (
          <circle key={s.id} cx={s.x} cy={s.y} r={1 + 3 * s.xg} className={s.goal ? 'goal' : undefined} />
        ))}
      </svg>
    </section>
  );
}
