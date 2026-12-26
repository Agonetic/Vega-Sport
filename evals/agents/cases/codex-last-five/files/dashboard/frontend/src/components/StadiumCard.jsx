import { t } from '../services/i18n.js';

export function StadiumCard({ stadium }) {
  return (
    <section className="card stadiumcard">
      <h2>{t('StadiumCard.title')}</h2>
      <img src={stadium.picture} alt="" width={320} height={180} />
      <p>
        {stadium.name}, {stadium.city}
      </p>
    </section>
  );
}
