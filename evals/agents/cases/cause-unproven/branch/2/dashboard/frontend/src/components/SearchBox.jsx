import { useState } from 'react';
import { t } from '../services/i18n.js';
import { search } from '../services/search.js';

export function SearchBox({ players }) {
  const [typed, setTyped] = useState('');
  const found = search(players, typed);
  return (
    <section className="searchbox">
      <h2>{t('SearchBox.title')}</h2>
      <input value={typed} onChange={(event) => setTyped(event.target.value)} aria-label={t('SearchBox.title')} />
      <ul>
        {found.slice(0, 8).map((player) => (
          <li key={player.id}>
            {player.name} <small>{player.club}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
