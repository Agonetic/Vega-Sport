import { t } from '../services/i18n.js';
import { formatKickoff } from '../services/dates.js';

export function SeasonMenu({ seasons = [], first }) {
  return (
    <section className="seasonmenu">
      <h2>{t('SeasonMenu.title')}</h2>
      <select>
        {seasons.map((s) => (
          <option key={s.id}>{s.name}</option>
        ))}
      </select>
      {first && <time>{formatKickoff(first.kickoff)}</time>}
    </section>
  );
}
