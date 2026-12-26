import { fold } from './fold.js';
import { getJson } from './http.js';

export const findPlayers = (season, text) => getJson('/api/players', { season, q: fold(text) });
export const fetchPlayer = (season, id) => getJson(`/api/players/${id}`, { season });
