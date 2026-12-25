import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';
import { crestUrl } from '../services/crests.js';

export function LineupBoard({ match, lineup = [] }) {
  return (
    <section className="lineupboard">
      <h2>{t('LineupBoard.title')}</h2>
      <p>{formatKickoff(match.kickoff)}</p>
      <ul>
        {lineup.map((p) => (
          <li key={p.id}>
            <img src={crestUrl(p.club)} alt="" width={20} height={20} />
            {p.name}
          </li>
        ))}
      </ul>
    </section>
  );
}
