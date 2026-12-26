import { t } from '../services/i18n.js';

const POSITIONS = ['GK', 'DF', 'MF', 'FW'];

export function RankingFilters({ value, onChange }) {
  return (
    <div className="chips">
      <select value={value.position} onChange={(e) => onChange({ ...value, position: e.target.value })} aria-label={t('RankingFilters.position')}>
        <option value="">{t('RankingFilters.all')}</option>
        {POSITIONS.map((p) => (
          <option key={p} value={p}>
            {t(`Position.${p}`)}
          </option>
        ))}
      </select>
      <input type="search" value={value.club} onChange={(e) => onChange({ ...value, club: e.target.value })} placeholder={t('RankingFilters.club')} />
    </div>
  );
}
