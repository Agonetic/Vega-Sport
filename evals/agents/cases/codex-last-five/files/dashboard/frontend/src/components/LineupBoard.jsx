import { t } from '../services/i18n.js';
import { lines } from '../services/formation.js';
import { minutesPlayed } from '../services/substitutions.js';

export function LineupBoard({ match }) {
  return (
    <section className="lineupboard card">
      <h2>{t('LineupBoard.title')}</h2>
      {['home', 'away'].map((side) => (
        <div key={side} className={`pitch ${side}`} data-lines={lines(match.lineups[side].formation).length}>
          {match.lineups[side].players.map((p) => (
            <span key={p.id} className="spot">
              {p.number} {p.name} <small>{minutesPlayed(match, p)}’</small>
            </span>
          ))}
        </div>
      ))}
    </section>
  );
}
