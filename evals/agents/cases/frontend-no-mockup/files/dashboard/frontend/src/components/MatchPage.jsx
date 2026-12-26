import { MatchHeader } from './MatchHeader.jsx';
import { MatchTimeline } from './MatchTimeline.jsx';
import { ShotMap } from './ShotMap.jsx';
import { LineupBoard } from './LineupBoard.jsx';

export default function MatchPage({ match }) {
  return (
    <main>
      <MatchHeader match={match} />
      <MatchTimeline match={match} />
      <ShotMap match={match} />
      <LineupBoard match={match} />
    </main>
  );
}
