import { t } from '../services/i18n.js';
import { record } from '../services/head-to-head.js';

export function HeadToHead({ meetings, clubId }) {
  const r = record(meetings, clubId);
  return (
    <section className="headtohead card">
      <h2>{t('HeadToHead.title')}</h2>
      <p>
        {r.won} · {r.drawn} · {r.lost}
      </p>
    </section>
  );
}
