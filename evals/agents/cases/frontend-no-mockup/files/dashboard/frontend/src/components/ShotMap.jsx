import { t } from '../services/i18n.js';
import { useResource } from '../services/resource.js';

export function ShotMap({ match }) {
  const { data } = useResource(`/api/matches/${match.id}/shots`);
  return (
    <section className="shotmap card">
      <h2>{t('ShotMap.title')}</h2>
      <svg viewBox="0 0 105 68" role="img" aria-label={t('ShotMap.title')}>
        {(data ?? []).map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={1 + 3 * s.xg} />)}
      </svg>
    </section>
  );
}
