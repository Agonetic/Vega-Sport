import { feeLabel } from './fees.js';

export const balance = (moves) => moves.reduce((n, m) => n + (m.direction === 'out' ? 1 : -1) * (m.fee ?? 0), 0);
export const moveLabel = (m) => (m.loan ? 'prêt' : feeLabel(m.fee));
