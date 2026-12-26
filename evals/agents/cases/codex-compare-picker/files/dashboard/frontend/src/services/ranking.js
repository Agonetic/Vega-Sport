import { again } from './again.js';
import { getJson } from './http.js';

export const fetchRanking = (season) => again(() => getJson('/api/ranking', { season }));
