import { t } from '../services/i18n.js';

const LINKS = ['/matchs', '/clubs', '/joueurs'];

export function SiteHeader() {
  return (
    <header className="siteheader">
      <a href="/">Vega</a>
      <nav>{LINKS.map((href) => <a key={href} href={href}>{t(`SiteHeader.${href.slice(1)}`)}</a>)}</nav>
    </header>
  );
}
