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
