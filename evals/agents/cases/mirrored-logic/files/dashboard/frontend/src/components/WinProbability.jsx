import { t } from '../services/i18n.js';
import { winProbabilityPoints } from '../services/win-probability.js';

export function WinProbability({ match }) {
  const points = winProbabilityPoints(match);
  return (
    <section className="winprobability card">
      <h2>{t('WinProbability.title')}</h2>
      <svg viewBox="0 0 600 160" width={600} height={160} role="img" aria-label={t('WinProbability.title')}>
        <polyline fill="none" stroke="currentColor" points={points.map((p) => `${p.x},${p.y}`).join(' ')} />
      </svg>
    </section>
  );
}
