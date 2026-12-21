import BoardStyle from "../../../../../src/components/RatingBoardStyle.jsx";
import AwardProfileStyle from "../../../../../src/components/AwardProfileStyle.jsx";
import archive from "../../../../../src/services/award-2026-12-14.json";
import Page from "../../../../../src/views/PlayerRankingPage.jsx";
import { localizedPageMetadata } from "../../../../../src/i18n/server.js";
import { renderDirectoryRoute } from "../../../../../src/server/directory-route.jsx";

export const dynamic = "force-static";
export const revalidate = 300;

export async function generateMetadata({ params }) {
  return localizedPageMetadata(
    "nav.playerRanking",
    "/classement-joueurs",
    "Classement Ballon d’Or",
    (await params)?.lang,
  );
}

// Keep the dated publication in this route's static payload.
function AwardPage() {
  return (
    <>
      <BoardStyle />
      <AwardProfileStyle />
      <Page archive={archive} />
    </>
  );
}

export default function BallonDorRoute() {
  return renderDirectoryRoute("classement-joueurs", AwardPage);
}
