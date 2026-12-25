import { feeLabel } from '../services/fees.js';
import { t } from '../services/i18n.js';

// transfers: [{ date, club, fee, loan }], newest first, as the API sends them.
export function PlayerFees({ transfers = [], lang = 'fr' }) {
  return (
    <section className="playerfees">
      <h2>{t('PlayerFees.title', lang)}</h2>
      <ul>
        {transfers.map((x) => (
          <li key={x.date}>
            {x.club} <strong>{feeLabel(x.fee)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
