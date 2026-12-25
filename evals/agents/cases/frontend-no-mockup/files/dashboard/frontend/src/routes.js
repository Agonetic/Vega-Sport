// Address of each page and the component that draws it.
export const routes = {
  '/matchs/:id': () => import('./components/MatchPage.jsx'),
  '/clubs/:id': () => import('./components/ClubHeader.jsx'),
  '/joueurs/:id': () => import('./components/PlayerCard.jsx'),
};
