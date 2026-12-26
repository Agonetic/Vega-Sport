import { t } from '../services/i18n.js';
import { avoided, saveRate } from '../services/keeper.js';

export function Keepers({ match }) {
  return (
    <section className="keepers card">
      <h2>{t('Keepers.title')}</h2>
      <ul className="rows">
        {match.keepers.map((k) => (
          <li key={k.id} className="row">
            <span className="grow">{k.name}</span>
            <span>{saveRate(k)} %</span>
            <b>{avoided(k)}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
