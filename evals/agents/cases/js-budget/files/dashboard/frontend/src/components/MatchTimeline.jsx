import { t } from '../services/i18n.js';

export function MatchTimeline({ match }) {
  const events = match.events ?? [];
  return (
    <section className="matchtimeline">
      <h2>{t('MatchTimeline.title')}</h2>
      <ol>
        {events.map((e) => (
          <li key={e.id}>
            <b>{e.minute}′</b> {e.player}
          </li>
        ))}
      </ol>
    </section>
  );
}
