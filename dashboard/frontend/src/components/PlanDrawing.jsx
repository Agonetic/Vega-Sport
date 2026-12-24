// One recorded match (Nice 2-3 Paris, 2026) drawn three times above the plans of /offres: its shots, one team's passes,
// then the same passes with one player in another’s place (Pro’s simulator). Server component: the pictures reach the browser as markup.
import s from "../views/PlansPage.module.css";

const SHOTS = [
  [79, 46, 0.02],
  [9, 43, 0.13],
  [86, 35, 0.07],
  [94, 34, 0.78],
  [102, 39, 0.5],
  [86, 33, 0.04],
  [88, 38, 0.14],
  [81, 27, 0.06],
  [100, 20, 0.07],
  [87, 23, 0.03],
  [77, 38, 0.03],
  [96, 38, 0.23],
  [90, 45, 0.06],
  [101, 23, 0.11],
  [96, 26, 0.02],
  [11, 24, 0.09],
  [29, 22, 0.02],
  [7, 34, 0.37],
]; // x, y (metres), xG
const PLAYERS = [
  [56, 31, 52],
  [69, 9, 34],
  [47, 18, 32],
  [43, 43, 27],
  [63, 21, 26],
  [57, 56, 24],
  [68, 18, 21],
  [62, 50, 18],
  [69, 32, 15],
  [68, 52, 8],
  [15, 36, 5],
]; // average x, y, passes
const PASSES = [
  [0, 1, 17],
  [0, 2, 14],
  [0, 3, 17],
  [0, 4, 10],
  [0, 5, 13],
  [0, 6, 11],
  [0, 7, 5],
  [0, 8, 5],
  [1, 2, 15],
  [1, 4, 13],
  [1, 6, 13],
  [2, 3, 8],
  [2, 4, 5],
  [2, 6, 4],
  [3, 4, 4],
  [3, 5, 11],
  [3, 6, 4],
  [4, 6, 6],
  [4, 7, 4],
  [4, 8, 5],
  [5, 7, 11],
  [5, 9, 6],
  [6, 8, 4],
  [7, 8, 5],
  [8, 9, 4],
]; // player, player, passes between them
// On Pro this player leaves the side, and another takes the place further up.
const OUT = 7;
const IN = [76, 58];

function Shots() {
  return SHOTS.map(([x, y, xg], i) => (
    <circle key={i} cx={x} cy={y} r={1 + 4 * Math.sqrt(xg)} />
  ));
}

function Passes({ swap }) {
  const spot = (i) => (swap && i === OUT ? IN : PLAYERS[i]);
  const moved = (...players) => (swap && players.includes(OUT)) || undefined;
  return (
    <>
      {PASSES.map(([a, b, count]) => (
        <path
          key={`${a}-${b}`}
          d={`M${spot(a).slice(0, 2)}L${spot(b).slice(0, 2)}`}
          strokeWidth={count / 9}
          data-in={moved(a, b)}
        />
      ))}
      {PLAYERS.map(([, , count], i) => (
        <circle
          key={i}
          cx={spot(i)[0]}
          cy={spot(i)[1]}
          r={1.4 + count / 26}
          data-in={moved(i)}
        />
      ))}
      {swap && (
        <circle cx={PLAYERS[OUT][0]} cy={PLAYERS[OUT][1]} r="2.4" data-out="" />
      )}
    </>
  );
}

export default function PlanDrawing({ plan }) {
  return (
    <svg viewBox="-.5 -.5 106 69" className={s.drawing} aria-hidden="true">
      <path
        className={s.field}
        d="M0 0h105v68H0zM52.5 0v68M0 14h16.5v40H0M105 14H88.5v40H105M61.5 34a9 9 0 1 1-18 0a9 9 0 1 1 18 0"
      />
      {plan === "free" ? <Shots /> : <Passes swap={plan === "pro"} />}
    </svg>
  );
}
