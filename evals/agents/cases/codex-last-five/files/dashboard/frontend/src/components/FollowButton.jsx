import { useState } from 'react';
import { t } from '../services/i18n.js';
import { followed, toggleFollowed } from '../services/followed.js';

export function FollowButton({ id, store = globalThis.localStorage }) {
  const [on, setOn] = useState(() => followed(store).includes(id));
  return (
    <button type="button" aria-pressed={on} onClick={() => setOn(toggleFollowed(store, id).includes(id))}>
      {t(on ? 'FollowButton.on' : 'FollowButton.off')}
    </button>
  );
}
