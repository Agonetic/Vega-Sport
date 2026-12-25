import { crestUrl } from './crests.js';
import { formatKickoff } from './dates.js';

// The card shown when a match link is posted elsewhere.
export function shareCard(match) {
  return {
    title: `${match.home.name} – ${match.away.name}`,
    description: formatKickoff(match.kickoff),
    image: crestUrl(match.home.id),
  };
}
