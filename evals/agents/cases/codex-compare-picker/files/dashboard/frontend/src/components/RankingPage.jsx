import { useEffect, useState } from 'react';
import { filterRows } from '../services/rank-filter.js';
import { fetchRanking } from '../services/ranking.js';
import { RankingFilters } from './RankingFilters.jsx';
import { RankingTable } from './RankingTable.jsx';

export function RankingPage({ season }) {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState({ position: '', club: '' });
  useEffect(() => {
    fetchRanking(season).then(setRows);
  }, [season]);
  return (
    <main className="rankingpage">
      <RankingFilters value={filter} onChange={setFilter} />
      <RankingTable rows={filterRows(rows, filter)} players={rows} />
    </main>
  );
}
