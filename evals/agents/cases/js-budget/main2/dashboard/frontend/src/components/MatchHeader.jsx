import { useEffect, useState } from 'react';
import { t } from '../services/i18n.js';
import { crestUrl } from '../services/crests.js';
import { formatKickoff } from '../services/dates.js';
import { mergeLive, nextRefresh } from '../services/live.js';

export function MatchHeader({ match: initial }) {
  const [match, setMatch] = useState(initial);
  useEffect(() => {
    const seconds = nextRefresh(match, Date.now(), document.hidden);
    if (!seconds) return undefined;
    const id = setTimeout(async () => {
      const answer = await fetch(`/api/read/matches/${match.id}/live`);
      const live = answer.ok ? await answer.json() : null;
      setMatch((m) => ({ ...mergeLive(m, live) }));
    }, seconds * 1000);
    return () => clearTimeout(id);
  }, [match]);
  return (
    <section className="matchheader">
      <h2>{t('MatchHeader.title')}</h2>
      <img src={crestUrl(match.home.id)} alt="" width={40} height={40} />
      <strong>{match.home.name}</strong>
      <time>{formatKickoff(match.kickoff)}</time>
    </section>
  );
}
