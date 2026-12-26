import { t } from '../services/i18n.js';
import { feeLabel } from '../services/fees.js';
import { seasonLabel } from '../services/season-label.js';

export function PlayerFees({ moves = [] }) {
  return (
    <section className="card playerfees">
      <h2>{t('PlayerFees.title')}</h2>
      <ul className="rows">
        {moves.map((m) => (
          <li key={m.id} className="row">
            <span>{seasonLabel(m.season)}</span>
            <span className="grow">{m.player}</span>
            <b>{feeLabel(m.fee)}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
