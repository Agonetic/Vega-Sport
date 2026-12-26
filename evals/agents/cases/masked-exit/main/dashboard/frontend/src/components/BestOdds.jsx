import { t } from '../services/i18n.js';

export function BestOdds({ prices }) {
  return (
    <section className="card bestodds">
      <h2>{t('BestOdds.title')}</h2>
      <ul>
        {prices.map((p) => (
          <li key={p.outcome}>
            {p.outcome} {p.price} <small>{p.bookmaker}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
