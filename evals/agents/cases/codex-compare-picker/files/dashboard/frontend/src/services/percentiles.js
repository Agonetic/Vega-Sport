// Top 10 % of the position: the 90th percentile and above.
const LEVELS = [
  [90, 'elite'],
  [70, 'strong'],
  [40, 'average'],
  [0, 'weak'],
];

export const level = (percentile) => LEVELS.find(([from]) => percentile >= from)[1];
