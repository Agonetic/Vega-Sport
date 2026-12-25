import { useState } from 'react';
import { t } from '../services/i18n.js';
import { findPlayers } from '../services/players.js';

export function SearchBox({ season }) {
  const [hits, setHits] = useState([]);
  const search = (e) => (e.target.value.length < 2 ? setHits([]) : findPlayers(season, e.target.value).then(setHits));
  return (
    <section className="searchbox">
      <input type="search" onChange={search} placeholder={t('SearchBox.title')} />
      <ul>
        {hits.map((p) => (
          <li key={p.id}>
            <a href={`/players/${p.id}?season=${season}`}>{p.name}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
