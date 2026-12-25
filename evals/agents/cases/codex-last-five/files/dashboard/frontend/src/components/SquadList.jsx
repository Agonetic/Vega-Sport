import { t } from '../services/i18n.js';
import { flagOf } from '../services/country-codes.js';
import { minutesShare } from '../services/minutes-share.js';
import { percent } from '../services/number-format.js';

export function SquadList({ players, matches }) {
  return (
    <section className="card squadlist">
      <h2>{t('SquadList.title')}</h2>
      <ul className="rows">
        {players.map((p) => (
          <li key={p.id} className="row">
            <img src={`/flags/${flagOf(p.country)}.svg`} alt="" width={18} height={12} />
            <span className="grow">{p.name}</span>
            <span>{t(`Position.${p.position}`)}</span>
            <b>{percent(minutesShare(p, matches))}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
