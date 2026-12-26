import { useState } from 'react';
import { t } from '../services/i18n.js';
import { mustAsk } from '../services/consent.js';

export function ConsentBanner({ saved, version, onAnswer }) {
  const [open, setOpen] = useState(mustAsk(saved, version));
  const answer = (yes) => (setOpen(false), onAnswer({ version, yes, at: Date.now() }));
  if (!open) return null;
  return (
    <div className="consent" role="dialog" aria-label={t('ConsentBanner.text')}>
      <p>{t('ConsentBanner.text')}</p>
      <button type="button" onClick={() => answer(false)}>
        {t('ConsentBanner.no')}
      </button>
      <button type="button" onClick={() => answer(true)}>
        {t('ConsentBanner.yes')}
      </button>
    </div>
  );
}
