// The existing rendering regression fixtures now exercise JSX via React SSR.
// There is no production HTML generator or compatibility renderer.
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {XgTimeline} from '../dashboard/frontend/src/components/Charts.jsx';
import {Media} from '../dashboard/frontend/src/components/UI.jsx';
import {MatchLink} from '../dashboard/frontend/src/components/MatchLink.jsx';
import PlayerMetrics from '../dashboard/frontend/src/components/PlayerMetrics.jsx';
import {FootballContext} from '../dashboard/frontend/src/hooks/FootballContext.jsx';
import {FootballDataClient} from '../dashboard/frontend/src/services/football-client.js';
export {endpointKeys,safeImageUrl} from '../dashboard/frontend/src/services/format.js';
export {normalizeShots} from '../dashboard/frontend/src/components/MatchSections.jsx';
function serialize(element,client){return renderToStaticMarkup(<FootballContext.Provider value={{href:(path,params={})=>path+'?'+new URLSearchParams(params),client}}>{element}</FootballContext.Provider>);}
export const xgTimeline=(match,options={})=>serialize(<XgTimeline match={match} {...options}/>);
export const media=(name,url,className)=>serialize(<Media name={name} url={url} className={className}/>);
export const playerMetrics=row=>serialize(<PlayerMetrics row={row} showMissing/>);
export class PitchExplorer extends FootballDataClient{
 fixtureRow(match){return serialize(<MatchLink match={match}/>,this);}
}

import PlayerSearchResults from '../dashboard/frontend/src/components/PlayerSearchResults.jsx';
import PlayerSeasonProfile from '../dashboard/frontend/src/components/PlayerSeasonProfile.jsx';
import {loadPlayerHonours} from '../dashboard/frontend/src/services/player-honours.js';
import ResourceBootstrap from '../dashboard/frontend/src/components/ResourceBootstrap.jsx';
export const renderSeasonSearch=(rows,query)=>renderToStaticMarkup(<FootballContext.Provider value={{rows,filters:{query},partial:false,href:(path,params={})=>path+'?'+new URLSearchParams(params)}}><PlayerSearchResults/></FootballContext.Provider>);
import {ResearchProvider} from '../dashboard/frontend/src/hooks/ResearchContext.jsx';
export const renderSeasonProfile=(rows,matches,id,bootstrap)=>renderToStaticMarkup(<ResourceBootstrap bootstrap={bootstrap}><FootballContext.Provider value={{season:'2026/2027',competitions:[],filters:{league:'all',minutes:1},focus:'all',data:{matches},setPlayer:()=>{},href:(page,params={})=>`${page}?${new URLSearchParams({season:'2026/2027',...params})}`}}><ResearchProvider><PlayerSeasonProfile id={id} rows={rows} scopeRows={rows}/></ResearchProvider></FootballContext.Provider></ResourceBootstrap>);
export async function preparePlayerHonoursBootstrap(id, name, projection) {
  // SSR receives data explicitly from this render's request. Priming the
  // browser's module cache must not make values visible to another request.
  return {
    createdAt: Date.now(),
    resources: {
      [`player-honours:${id}`]: await loadPlayerHonours(
        id, name, async () => Response.json(projection),
      ),
    },
  };
}
import {historicalRows,historicalScore} from '../dashboard/shared/openfootball-history.js';
import {ArchiveResults,ArchiveMatchDetail} from '../dashboard/frontend/src/components/Archive.jsx';
import {archiveRows,buildArchiveSeason} from '../dashboard/frontend/src/services/archive.js';
export const renderArchiveResults=(results,goals=null,competition='all',query='')=>serialize(<ArchiveResults rows={archiveRows(buildArchiveSeason(results,goals),competition,query)} pagination={{page:1,pages:1}} onPage={()=>{}} matchHref={(match)=>'/archives/?m='+encodeURIComponent(match.key)}/>);
export const renderArchiveMatch=(match)=>serialize(<ArchiveMatchDetail match={match} backHref="/archives/"/>);
import ArchiveAttribution from '../dashboard/frontend/src/components/ArchiveAttribution.jsx';
import { Moment } from '../dashboard/frontend/src/components/MatchSummaryShots.jsx';
import MatchShotMap from '../dashboard/frontend/src/components/MatchShotMap.jsx';
import SeasonShots from '../dashboard/frontend/src/components/SeasonShots.jsx';
import { ShotPair } from '../dashboard/frontend/src/components/ClubScoutUI.jsx';
export const renderSummaryMoment = (props) => serialize(<Moment {...props} />);
export const renderMatchShotMap = (match, initialPeriod = 'all') => serialize(<MatchShotMap match={match} initialPeriod={initialPeriod} />);
export const renderSeasonShots = (shots, options = {}) => serialize(<SeasonShots shots={shots} {...options} />);
export const renderClubShotPair = (profile) => serialize(<ShotPair profile={profile} />);
export const renderArchiveAttribution=()=>serialize(<ArchiveAttribution/>);
