import { t } from '../services/i18n.js';
import { xgSteps } from '../services/xg-race.js';

const W = 600;
const H = 140;

export function XgRace({ match }) {
  const both = { home: xgSteps(match, 'home'), away: xgSteps(match, 'away') };
  const top = Math.max(1, both.home.at(-1).xg, both.away.at(-1).xg);
  const line = (steps) => steps.map((s) => `${(s.minute / match.minutes) * W},${H - (s.xg / top) * H}`).join(' ');
  return (
    <section className="xgrace card">
      <h2>{t('XgRace.title')}</h2>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={t('XgRace.title')}>
        <polyline fill="none" stroke="currentColor" points={line(both.home)} />
        <polyline fill="none" stroke="currentColor" opacity={0.5} points={line(both.away)} />
      </svg>
    </section>
  );
}
