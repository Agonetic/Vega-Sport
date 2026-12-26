import { per90 } from './per90.js';

export const passRate = (p) => (p.passes ? Math.round((100 * p.passes_completed) / p.passes) : null);
export const progressivePer90 = (p) => +per90(p.progressive_passes, p.minutes).toFixed(1);
