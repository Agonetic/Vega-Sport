import { t } from '../services/i18n.js';
import { shares } from '../services/odds.js';

export function OddsLine({ odds }) {
  if (!odds) return null;
  return (
    <section className="oddsline card">
      <h2>{t('OddsLine.title')}</h2>
      <ul className="rows">
        {shares(odds).map((s, i) => (
          <li key={i} className="row">
            <span className="grow">{t(`OddsLine.${['home', 'draw', 'away'][i]}`)}</span>
            <b>{s} %</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
