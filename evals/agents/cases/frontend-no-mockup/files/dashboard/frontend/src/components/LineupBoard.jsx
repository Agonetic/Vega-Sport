import { t } from '../services/i18n.js';
import { useResource } from '../services/resource.js';

export function LineupBoard({ match }) {
  const { data } = useResource(`/api/matches/${match.id}/lineup`);
  return (
    <section className="lineupboard card">
      <h2>{t('LineupBoard.title')}</h2>
      <ol>{(data ?? []).map((p) => <li key={p.player_id}>{p.position}</li>)}</ol>
    </section>
  );
}
