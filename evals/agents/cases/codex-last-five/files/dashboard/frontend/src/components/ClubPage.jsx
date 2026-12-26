import { ClubHeader } from './ClubHeader.jsx';
import { InjuryList } from './InjuryList.jsx';
import { NewsRail } from './NewsRail.jsx';
import { PlayerFees } from './PlayerFees.jsx';
import { RankingTable } from './RankingTable.jsx';
import { SquadList } from './SquadList.jsx';
import { StadiumCard } from './StadiumCard.jsx';
import { TeamPress } from './TeamPress.jsx';

// matches: every match of the club this season, as /api/clubs/:id/matches sends them
//   { id, status: 'scheduled' | 'live' | 'finished' | 'postponed', kickoff, home: { id, name }, away: { id, name }, score: { home, away }, minutes }
// players: the squad, { id, name, position: 'GK' | 'DF' | 'MF' | 'FW', country, minutes, goals }
export function ClubPage({ club, matches, players, table, injuries, moves }) {
  const next = matches.find((m) => m.status === 'scheduled') ?? matches.at(-1);
  return (
    <main className="clubpage">
      <ClubHeader match={next} />
      <RankingTable table={table} clubId={club.id} />
      <SquadList players={players} matches={matches} />
      <InjuryList injuries={injuries} />
      <TeamPress team={club} />
      <PlayerFees moves={moves} />
      <StadiumCard stadium={club.stadium} />
      <NewsRail match={next} />
    </main>
  );
}
