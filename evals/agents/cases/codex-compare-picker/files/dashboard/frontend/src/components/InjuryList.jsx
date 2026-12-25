import { t } from '../services/i18n.js';
import { absence } from '../services/injuries.js';

export function InjuryList({ injuries }) {
  return (
    <section className="card injurylist">
      <h2>{t('InjuryList.title')}</h2>
      <ul className="rows">
        {injuries.map((i) => (
          <li key={i.player.id} className="row">
            <span className="grow">{i.player.name}</span>
            <span>{i.kind}</span>
            <time>{absence(i).until}</time>
          </li>
        ))}
      </ul>
    </section>
  );
}
