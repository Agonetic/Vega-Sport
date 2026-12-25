// `.vx-range`: two sliders over one track. Its rule is stronger than the site's text fields (styles.css), whose box hid
// the first handle.
export const lensStyles = /*css*/ `
.vx-models,.vx-replay,.vx-links,.vx-tools,.vx-native,.vx-attacks,.vx-pairs,.vx-chart,.vx-log,.vx-shot-list,.vx-rewind {
  min-width:0;font:inherit;font-size:13px;font-variant-numeric:tabular-nums;color:var(--ink-strong)
}
.vx-models,.vx-replay {--ms-fill:color-mix(in srgb,var(--ink-strong) 6%,var(--bg));--ms-line:color-mix(in srgb,var(--ink-strong) 12%,var(--bg));--ms-blue:light-dark(#2264a9,#91c3fa)}
.vx-models {padding:16px 0;border-block:1px solid var(--ms-line);grid-column:1/-1}
.ma-analyses .vx-models {padding:0;border:0}
.vx-tools,.vx-modes,.vx-clock,.vx-native,.vx-pairs header,.vx-attacks,.vx-loss,.vx-shot-list,.vx-shot-list button,.vx-icons,.vx-transport,.vx-readout,.vx-key,.vx-moment {
  display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap
}
.vx-tools,.vx-native,.vx-loss,.vx-pairs header,.vx-readout {justify-content:space-between}
.vx-tools h2,.vx-replay h2,.vx-links h3 {font-size:16px;font-weight:600;letter-spacing:-.02em;margin:0}
.vx-head {margin-top:-5px}
.vx-clock {gap:8px;max-width:100%}
.vx-clock select,.vx-clock button,.vx-transport button,.vx-rewind,.vx-inputs input {
  font:inherit;font-size:13px;border:1px solid var(--ms-line);border-radius:8px;padding:7px 10px;
  max-width:100%;background:var(--ms-fill);color:var(--ink-strong);min-height:34px
}
.vx-range {display:flex;align-items:center;gap:9px}
.vx-range>div {width:clamp(128px,18vw,290px);position:relative;height:3px;background:linear-gradient(to right,var(--ms-line) var(--lo),var(--ms-blue) var(--lo) var(--hi),var(--ms-line) var(--hi))}
.vx-range input[type=range]:is(*,:focus-visible) {position:absolute;inset:-9px 0 auto;appearance:none;width:100%;height:20px;min-height:0;margin:0;padding:0;border:0;background:transparent;pointer-events:none}
.vx-range input:focus-visible::-webkit-slider-thumb {outline:2px solid var(--ms-blue);outline-offset:2px}
.vx-range input::-webkit-slider-thumb {appearance:none;border-radius:50%;height:14px;width:14px;cursor:grab;background:var(--ink-strong);pointer-events:auto}
.vx-range input::-moz-range-thumb {height:14px;width:14px;cursor:grab;pointer-events:auto}
.vx-modes {gap:4px 17px}
.vx-modes button,.vx-table button,.vx-icons button,.vx-events button,.vx-shot-list button,.vx-attacks button {
  display:inline-flex;align-items:center;gap:6px;border:0;padding:0;background:none;color:var(--muted);font:inherit;text-align:left
}
.vx-modes button {font-size:13px;min-height:34px;font-weight:500;border-bottom:2px solid transparent}
.vx-modes button b {font-weight:550;opacity:.8}
.vx-modes button:hover,.vx-table button:hover,.vx-icons button:hover,.vx-attacks button:hover,.vx-shot-list button:hover {color:var(--ink-strong)}
.vx-modes button[aria-pressed=true],.vx-attacks button[aria-pressed=true] {border-color:var(--ink-strong);color:var(--ink-strong)}
.vx-columns,.vx-links>div {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px clamp(22px,3vw,44px);margin-top:12px}
.vx-columns>section {min-width:0}.vx-columns>section:only-child {grid-column:1/-1}
.vx-table,.vx-zone-table table {border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;width:100%;color:var(--ink-strong);text-align:right}
.vx-table :is(td,th) {font-weight:500;font-size:13px;background:none;color:inherit;padding:11px 6px;border-bottom:1px solid var(--ms-line);text-align:right;line-height:1.35}
.vx-table th,.vx-table small {font-size:12px;color:var(--muted)}
.vx-table :is(td,th):first-child {text-align:left}
.vx-table button {color:inherit;text-align:left}
.vx-table tr[data-active] {cursor:pointer}
.vx-table tr[data-active=true],.vx-table tr[data-active]:hover {background:var(--ms-fill)}
.vx-table tr[data-active=true] td:first-child {box-shadow:inset 2px 0 var(--mx-team,var(--ms-blue))}
.vx-table tbody th {font-weight:600;color:var(--ink-strong)}
.vx-table small {font-weight:400}
.vx-scroll {max-height:490px;overflow:auto;scrollbar-width:thin}
.vx-table thead {position:sticky;top:0;background:var(--bg);z-index:1}
.vx-value h3 {margin-top:20px}
.vx-native,.vx-key,.vx-loss,.vx-moment {font-size:12px;color:var(--muted);line-height:1.6;padding:8px 0}
.vx-native b,.vx-loss b {font-weight:550;color:var(--ink-strong)}
.vx-loss {border-bottom:1px solid var(--ms-line)}
.vx-links {padding-top:17px;border-top:1px solid var(--ms-line)}
.vx-links>div {align-items:start}
.vx-links [data-club=home],.vx-replay [data-club=home] {--mx-team:var(--home)}
.vx-links [data-club=away],.vx-replay [data-club=away] {--mx-team:var(--away)}
.vx-table i,.vx-attacks i,.vx-team i,.vx-shot-list i,.vx-moment i {background:var(--mx-team);width:7px;height:7px;border-radius:50%;display:inline-block;margin-right:6px;flex:none}
.vx-pairs header {margin:10px 0}
.mx-studio>aside>.vx-pairs {flex:1;display:flex;flex-direction:column}.mx-studio>aside>.vx-pairs>div {flex:1}
.vx-pairs>div {min-height:45px;padding:7px 0;display:grid;align-items:center;grid-template-columns:minmax(47px,auto) 1fr minmax(47px,auto);gap:8px;text-align:center;border-bottom:1px solid var(--ms-line);font-size:13px}
.vx-pairs b {text-align:left;font-weight:550}
.vx-pairs b:last-child {text-align:right}
.vx-pairs span {color:var(--muted)}
.vx-pairs header .mx-key {display:none}
.vx-momentum .vx-pairs header .mx-key,.mx-studio:not(.mx-press)>.vx-pairs header .mx-key {display:flex}
.vx-momentum .vx-pairs h3 {display:none}
.vx-press .vx-pairs {margin-top:20px}
.vx-momentum .vx-pairs header {min-height:26px;margin:0}
.vx-momentum .vx-pairs .mx-key {width:100%;justify-content:space-between}
.vx-attacks {gap:5px 16px;max-height:80px;overflow:auto;scrollbar-width:thin}
.vx-attacks button {min-height:35px;border-bottom:2px solid transparent}
.vx-shot-list {border-top:1px solid var(--ms-line);padding:10px 0;font-size:12px;margin-top:12px}
.vx-shot-list button {min-height:32px}
.vx-shot-list svg {width:13px}
.vx-icons {gap:6px}
.vx-icons button {width:32px;height:32px;justify-content:center}
.vx-icons svg {width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.vx-zgrid {display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) minmax(312px,.8fr);gap:16px;align-items:start;margin-top:10px}
.vx-zgrid[data-solo=true] {grid-template-columns:minmax(0,1.6fr) minmax(320px,1fr)}
.vx-zgrid h3 {display:flex;align-items:center;justify-content:space-between;margin:0;font-weight:550;font-size:14px;height:37px}
.vx-zgrid h3 span {border-left:3px solid var(--mx-team);padding-left:9px}
.vx-half {display:block;width:100%;background:var(--ms-pitch);border:1px solid var(--ms-pitch-line)}
.vx-half g[role] {cursor:pointer;fill:var(--mx-team);stroke:transparent;stroke-width:.2}
.vx-half g[role]:is(:hover,:focus-visible,[aria-pressed=true]) {stroke:var(--ink-strong)}
.vx-half text {font-size:2.3px;text-anchor:middle;font-weight:650;fill:var(--ink-strong);stroke:none;pointer-events:none}
.vx-half .vx-xg {font-size:1.56px;font-weight:500}
.vx-zone-table td[data-diff=up] {color:var(--ms-green)}
.vx-zone-table td[data-diff=down] {color:var(--ms-gold)}
.vx-zone-table {max-height:clamp(330px,27vw,465px);overflow:auto;scrollbar-width:thin}
.vx-zone-table :is(td,th) {padding:7px 5px}
.vx-zone-table td:nth-child(3) {color:var(--muted)}
.vx-zgrid[data-solo=true] .vx-zone-table {max-height:none}
.vx-chart {position:relative;margin:20px 0 0;padding-block:28px}
.vx-chart svg {display:block;width:100%;height:clamp(176px,20vw,298px)}
.vx-chart input {position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:crosshair;opacity:0}
.vx-chart:focus-within {outline:1px solid var(--muted)}
.vx-team {position:absolute;inset:0 0 auto;font-weight:500}
.vx-team[data-club=away] {inset:auto 0 0}
.vx-team b {float:right}
.vx-events {position:relative;height:50px;border-block:1px solid var(--ms-line)}
.vx-events button {position:absolute;color:var(--mx-team);padding:3px;transform:translateX(-50%);font-size:14px;line-height:1}
.vx-events button:hover {z-index:2;background:var(--ms-fill)}
.vx-moment {padding:2px 0;gap:4px}
.vx-inputs {display:grid;grid-template-columns:repeat(auto-fit,minmax(108px,1fr));gap:8px;margin-top:12px}
.vx-inputs label {display:grid;gap:5px;color:var(--muted);font-size:12px}
.vx-inputs input {width:100%;min-width:0}
.vx-replay {padding:24px 0}
.vx-board {display:grid;grid-template-columns:1fr auto 1fr;gap:24px;align-items:center;margin:20px auto;font-size:clamp(16px,2vw,24px);font-weight:550}
.vx-board span:first-child {text-align:right}
.vx-board b {font-size:clamp(26px,3vw,42px);font-weight:600}
.vx-transport {gap:6px}
.vx-transport input {flex:1;min-width:90px;accent-color:var(--ms-blue);margin-inline:12px}
.vx-transport output {min-width:34px}
.vx-log {display:grid;gap:10px;margin-top:20px}
.vx-log span {border-left:2px solid var(--mx-team);padding-left:10px}
.vx-log b {font-weight:500;margin-right:12px}
.vx-readout {color:var(--muted);padding:20px 0;margin-bottom:12px;border-bottom:1px solid var(--ms-line)}
.vx-readout b {color:var(--ink-strong);margin-inline:4px 10px}
@media (max-width:1100px){
  .vx-zgrid {grid-template-columns:repeat(2,minmax(0,1fr))}
  .vx-zone-table {grid-column:1/-1;max-height:370px}
  .vx-zgrid[data-solo=true] {grid-template-columns:minmax(0,1fr)}
  .vx-half .vx-xg {font-size:1.88px}
  .vx-columns,.vx-links>div {grid-template-columns:minmax(0,1fr)}
}
@media (max-width:700px){
  .vx-modes {gap:3px 11px}.vx-modes button,.vx-clock select {font-size:12px}
  .vx-zgrid {grid-template-columns:minmax(0,1fr);gap:6px}
  .vx-zone-table {max-height:350px}
  .vx-tools {gap:5px 12px}
  .vx-table :is(td,th) {font-size:11px;padding:10px 3px}
  .vx-range {width:100%}
  .vx-range>div {flex:1}
  .vx-transport input {flex-basis:70%;margin-left:0}
  .vx-grid button {font-size:10px;overflow:hidden}
  .vx-inputs {grid-template-columns:repeat(2,minmax(0,1fr))}
  .vx-board {gap:12px}
  .vx-zones .vx-icons {margin-left:auto}
  .vx-momentum .vx-modes button {font-size:12px}
}
`;
