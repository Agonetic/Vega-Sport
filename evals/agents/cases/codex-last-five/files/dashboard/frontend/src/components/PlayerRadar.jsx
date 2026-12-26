import { t } from '../services/i18n.js';
import { radarPoints } from '../services/radar.js';

export function PlayerRadar({ player, best }) {
  const points = radarPoints(player, best);
  return (
    <section className="playerradar card">
      <h2>{t('PlayerRadar.title')}</h2>
      <svg viewBox="0 0 200 200" width={320} height={320} role="img" aria-label={t('PlayerRadar.title')}>
        <circle cx={100} cy={100} r={90} fill="none" stroke="currentColor" opacity={0.2} />
        <polygon points={points.map((p) => `${p.x},${p.y}`).join(' ')} opacity={0.5} />
      </svg>
    </section>
  );
}
