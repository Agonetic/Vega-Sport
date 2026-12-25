import { t } from '../services/i18n.js';
import { chancesByQuarter } from '../services/chances.js';

export function Chances({ match }) {
  const bars = chancesByQuarter(match);
  return (
    <section className="chances card">
      <h2>{t('Chances.title')}</h2>
      <svg viewBox={`0 0 ${bars.length * 40} 120`} width={600} height={160} role="img" aria-label={t('Chances.title')}>
        {bars.map((b, i) => (
          <g key={b.from} transform={`translate(${i * 40} 60)`}>
            <rect x={6} y={-40 * b.home} width={28} height={40 * b.home} />
            <rect x={6} width={28} height={40 * b.away} opacity={0.5} />
          </g>
        ))}
      </svg>
    </section>
  );
}
