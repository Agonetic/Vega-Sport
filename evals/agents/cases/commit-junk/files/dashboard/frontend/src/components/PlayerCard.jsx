import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function PlayerCard({ player, next }) {
  return (
    <section className="playercard">
      <h2>{t('PlayerCard.title')}</h2>
      <strong>{player.name}</strong>
      {next && <time>{formatKickoff(next.kickoff)}</time>}
    </section>
  );
}
