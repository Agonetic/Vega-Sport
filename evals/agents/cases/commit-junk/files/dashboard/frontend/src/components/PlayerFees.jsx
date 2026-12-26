import { t } from '../services/i18n.js';
import { feeLabel } from '../services/fees.js';
import { fold } from '../services/fold.js';

export function PlayerFees({ transfers = [], club = '' }) {
  return (
    <section className="playerfees">
      <h2>{t('PlayerFees.title')}</h2>
      <ul>
        {transfers
          .filter((x) => fold(x.club).includes(fold(club)))
          .map((x) => (
            <li key={x.id}>
              {x.club} {feeLabel(x.fee)}
            </li>
          ))}
      </ul>
    </section>
  );
}
