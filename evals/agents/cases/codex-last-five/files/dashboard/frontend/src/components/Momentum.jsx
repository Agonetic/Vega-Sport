import { t } from '../services/i18n.js';
import { momentum } from '../services/momentum.js';

export function Momentum({ match }) {
  const bars = momentum(match);
  return (
    <section className="momentum card">
      <h2>{t('Momentum.title')}</h2>
      <svg viewBox={`0 0 ${bars.length * 10} 90`} width={600} height={90} role="img" aria-label={t('Momentum.title')}>
        {bars.map((b, i) => (
          <rect key={b.from} x={i * 10 + 1} width={8} y={b.value > 0 ? 45 - 45 * b.value : 45} height={45 * Math.abs(b.value)} />
        ))}
      </svg>
    </section>
  );
}
