import { t } from '../services/i18n.js';
import { ageOn } from '../services/age.js';
import { feeLabel } from '../services/fees.js';
import { byMinute } from '../services/minutes.js';

export function PlayerCard({ player, today }) {
  return (
    <section className="playercard">
      <h2>{t('PlayerCard.title')}</h2>
      <p>{ageOn(player.birth, today)}</p>
      <p>{feeLabel(player.lastFee)}</p>
      <ol>{[...player.goals].sort(byMinute).map((g) => <li key={g.id}>{g.minute}</li>)}</ol>
    </section>
  );
}
