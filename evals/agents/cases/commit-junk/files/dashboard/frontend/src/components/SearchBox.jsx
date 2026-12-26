import { t } from '../services/i18n.js';
import { fold } from '../services/fold.js';
import { formatKickoff } from '../services/dates.js';

export function SearchBox({ query = '', players = [], matches = [] }) {
  const q = fold(query);
  return (
    <section className="searchbox">
      <h2>{t('SearchBox.title')}</h2>
      <ul>
        {players
          .filter((p) => fold(p.name).includes(q))
          .map((p) => (
            <li key={p.id}>{p.name}</li>
          ))}
        {matches
          .filter((m) => fold(`${m.home.name} ${m.away.name}`).includes(q))
          .map((m) => (
            <li key={m.id}>
              {m.home.name} – {m.away.name}, {formatKickoff(m.kickoff)}
            </li>
          ))}
      </ul>
    </section>
  );
}
