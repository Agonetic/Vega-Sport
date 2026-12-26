import { fold } from './fold.js';

export const slug = (name, id) => `${fold(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${id}`;
