import { MatchHeader } from './MatchHeader.jsx';
import { MatchTimeline } from './MatchTimeline.jsx';
import { WinProbability } from './WinProbability.jsx';
import { Chances } from './Chances.jsx';
import { ShotMap } from './ShotMap.jsx';
import { LineupBoard } from './LineupBoard.jsx';

export default function MatchPage({ match }) {
  return (
    <main>
      <MatchHeader match={match} />
      <MatchTimeline match={match} />
      <WinProbability match={match} />
      <Chances match={match} />
      <ShotMap match={match} />
      <LineupBoard match={match} />
    </main>
  );
}
