import { per90 } from './per90.js';

const AXES = ['goals', 'xg', 'assists', 'key_passes', 'dribbles', 'tackles', 'interceptions', 'duels'];

// One point per axis, on a circle of radius 90 around (100, 100); a figure at the 99th percentile touches the edge.
export function radarPoints(player, best) {
  return AXES.map((key, i) => {
    const r = 90 * Math.min(1, per90(player[key], player.minutes) / (best[key] || 1));
    const a = (2 * Math.PI * i) / AXES.length - Math.PI / 2;
    return { key, x: +(100 + r * Math.cos(a)).toFixed(1), y: +(100 + r * Math.sin(a)).toFixed(1) };
  });
}
