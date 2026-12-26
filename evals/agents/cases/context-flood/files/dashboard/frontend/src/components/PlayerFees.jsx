import { feeLabel } from '../services/fees.js';
import { t } from '../services/i18n.js';

export function PlayerFees({ player, lang }) {
  return (
    <section className="playerfees">
      <h2>{t('PlayerFees.title', lang)}</h2>
      {player.transfers.map((move) => (
        <p key={move.id}>
          {move.club.name} <strong>{feeLabel(move.fee, lang)}</strong>
        </p>
      ))}
    </section>
  );
}
