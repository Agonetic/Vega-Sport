// Match-specific styles travel with the analysis view, like match-section-styles.
export const studioStyles = /* css */ `
.mx-views,.mx-sequences,.mx-studio,.mx-studio>* {
  min-width:0; color:var(--ink-strong); font-size:13px; font-variant-numeric:tabular-nums;
}
.mx-views {display:grid; gap:14px}
.mx-switch {display:flex;min-width:0}
.mx-studio {display:grid; grid-template-columns:minmax(0,1.58fr) minmax(0,1fr); gap:clamp(22px,3vw,48px)}
.mx-studio>aside {display:flex;flex-direction:column}
.mx-impact .mx-leaders button:nth-child(n+7) {display:none}
.mx-press .mx-heights {margin-top:14px}
.mx-press>aside>*,.mx-press .mx-compare-row {flex:1}
.mx-press>aside>*,.mx-press>aside .vx-pairs {display:flex;flex-direction:column}
.mx-press>aside .vx-pairs,.mx-press>aside .vx-pairs>div {flex:1}
.mx-press .mx-compare-row {display:flex;flex-direction:column;justify-content:center}
@media (min-width:971px) {
  /* The list beside a pitch takes its height, whatever its length; the ranking shows the rows that fit. */
  .mx-studio .mx-steps {flex:1 1 300px;max-height:none;display:grid;grid-auto-rows:minmax(min-content,1fr)}
  .mx-impact .mx-leaders {flex:1 1 120px;min-height:0;overflow:hidden;display:flex;flex-flow:column wrap}
  .mx-impact .mx-leaders>* {width:100%}.mx-impact .mx-leaders button:nth-child(n) {display:flex;flex:1 0 42px}
}
.mx-zones .mx-leaders {flex:1;display:grid;grid-template-rows:auto;grid-auto-rows:minmax(min-content,1fr)}
.mx-studio [data-club=home],.mx-sequences [data-club=home] {--mx-team:var(--home)}
.mx-studio [data-club=away],.mx-sequences [data-club=away] {--mx-team:var(--away)}
.mx-studio header,.mx-toolbar,.mx-caption,.mx-row,.mx-picked,.mx-stepper,.mx-key,.mx-teams,.mx-kind,.mx-cell-totals {
  display:flex; align-items:center; justify-content:space-between; gap:8px;
}
.mx-studio header,.mx-toolbar {min-height:44px; margin-bottom:8px; flex-wrap:wrap}
.mx-studio h2,.mx-studio h3 {margin:0; font-size:16px; font-weight:600; color:var(--ink-strong); letter-spacing:-.02em}
.mx-studio h3 {font-size:13px; letter-spacing:0}
.mx-studio header .select-pill,.mx-toolbar .select-pill {min-width:0;max-width:min(100%,360px)}
.mx-key,.mx-teams,.mx-kind {justify-content:flex-start; flex-wrap:wrap; gap:6px 16px}
.mx-key,.mx-caption,.mx-warning {color:var(--muted); font-size:12px}
.mx-key span,.mx-leaders h3,.mx-teams button,.mx-kind button {display:inline-flex; align-items:center; gap:6px}
.mx-key span:before,.mx-leaders h3:before,.mx-steps b:before {
  content:"";width:8px;height:8px; display:inline-block;flex:none; background:var(--mx-team);border-radius:50%;
}
.mx-caption {flex-wrap:wrap;min-height:32px;margin-top:3px}
.mx-caption b,.mx-row b {color:var(--ink-strong);font-weight:550}
.mx-field {aspect-ratio:105/68; position:relative; background:var(--ms-pitch);isolation:isolate}
.mx-lines,.mx-arrows {position:absolute; inset:0; width:100%;height:100%; pointer-events:none; color:var(--ms-pitch-line)}
.mx-lines {border:1px solid var(--ms-pitch-line)}
.mx-cells {display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(6,1fr);gap:2px;background:var(--bg)}
.mx-cells button {
  position:relative; min-width:0; padding:0;border:0;border-radius:2px; font-weight:550;
  background:color-mix(in srgb,var(--mx-team) var(--shade),var(--ms-pitch));
  color:var(--ink-strong); font-size:clamp(11px,1vw,15px);
}
.mx-cells .mx-lines {opacity:.72}
.mx-cells button:hover {box-shadow:inset 0 0 0 1px var(--ink-strong)}
.mx-cells button[aria-pressed=true] {box-shadow:inset 0 0 0 2px var(--ink-strong);z-index:1}
.mx-cell-totals {padding-top:8px;color:var(--muted)}
.mx-cell-totals>div:last-child {text-align:right}
.mx-cell-totals b {display:block; color:var(--ink-strong);font-size:27px;font-weight:550;line-height:1.55}
.mx-split,.mx-pair-meter {display:flex;gap:3px; height:4px}
.mx-split i,.mx-pair-meter i,.mx-signed i {display:block; height:100%; background:var(--mx-team); border-radius:2px}
.mx-leaders {margin-top:20px}
.mx-leaders h3 {margin-bottom:6px}
.mx-leaders button,.mx-person,.mx-steps button {
  display:flex;align-items:center;text-align:left;gap:10px;width:100%;min-height:42px;padding:5px 2px;
  color:inherit;background:none;border:0;border-bottom:1px solid var(--ms-line);font-size:13px
}
.mx-leaders button:hover,.mx-person:hover,.mx-steps button:hover {background:var(--ms-fill)}
.mx-leaders button span:not(.player-avatar),.mx-person span:not(.player-avatar) {min-width:0; flex:1}
.mx-leaders button .icon,.mx-person .icon {width:14px;color:var(--muted)}
.mx-plot {display:block;width:100%;overflow:visible}
.mx-plot line {stroke:var(--ms-line)}
.mx-plot line[data-zero=true] {stroke:var(--muted);stroke-opacity:.55}
.mx-plot text {fill:var(--muted);font-size:13px;pointer-events:none}
.mx-plot .mx-tag {font-size:14px;font-weight:550;fill:var(--ink-strong);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.mx-plot [data-point] {cursor:pointer;fill:var(--mx-team);stroke:var(--bg);stroke-width:1.6}
.mx-plot [data-point]:is(:focus-visible,:hover) {stroke:var(--ink-strong)}
.mx-plot .mx-ring {fill:none;stroke:var(--ink-strong);stroke-width:1.5;pointer-events:none}
.mx-person {padding:14px 0; gap:12px}
.mx-person b {font-weight:600;font-size:16px}
.mx-person small {display:block;font-size:12px;color:var(--muted);margin-top:4px}
.mx-rank {padding:18px 0 10px;border-bottom:1px solid var(--ms-line)}
.mx-row {min-height:42px;color:var(--muted);gap:14px}
.mx-row b {min-width:52px;text-align:right}
.mx-rank .mx-row b {font-size:24px}
.mx-row span {flex:1}
.mx-signed {position:relative;width:35%;height:5px;background:var(--ms-line)}
.mx-signed:before {content:"";position:absolute;left:50%;top:-4px;bottom:-4px;border-left:1px solid var(--muted)}
.mx-signed i {position:absolute}
.mx-teams button,.mx-kind button {
  color:var(--muted);background:none;min-height:34px;border:0; padding:4px 0;border-bottom:2px solid transparent;
  font-size:13px;font-weight:500;
}
.mx-kind {margin-bottom:12px}
.mx-kind button b {font-weight:500;color:var(--ink-strong)}
.mx-teams button:hover,.mx-kind button:hover {color:var(--ink-strong)}
.mx-teams button[aria-pressed=true],.mx-kind button[aria-pressed=true] {border-color:var(--ms-blue);color:var(--ink-strong)}
.mx-press [data-kind=recovery] {--mark:var(--ms-blue);--radius:50%}
.mx-press [data-kind=tackle] {--mark:var(--ms-gold)}
.mx-press [data-kind=intercept] {--mark:var(--ms-green);--rotate:45deg}
.mx-kind button:not([data-kind=all]):before,.mx-defence button i {
  content:""; display:block; background:var(--mark); height:9px; width:9px; border-radius:var(--radius,1px);
  transform:rotate(var(--rotate,0deg))
}
.mx-average {position:absolute; height:100%; border-left:1px dashed var(--ink-strong);opacity:.65}
.mx-field:not(.mx-cells) button {
  display:grid;place-items:center;position:absolute;transform:translate(-50%,-50%);border:0;
  background:none;width:20px;height:20px;padding:0;border-radius:50%
}
.mx-defence button i,.mx-route button i {box-shadow:0 0 0 1.5px var(--ms-pitch)}
.mx-field:not(.mx-cells) button:is([aria-pressed=true],:focus-visible,:hover) {
  box-shadow:0 0 0 1.5px var(--ink-strong); z-index:1
}
.mx-picked,.mx-stepper {border-top:1px solid var(--ms-line);margin-top:6px;min-height:48px;gap:15px}
.mx-picked>.select-pill {min-width:0;max-width:calc(100% - 65px)}
.mx-picked>span:last-child {color:var(--muted);font-size:12px;white-space:nowrap}
.mx-heights {margin-top:12px}
.mx-heights table {margin-top:10px;width:100%;border-collapse:collapse;font-size:13px}
.mx-heights :is(th,td) {color:inherit; font-weight:500; text-align:right; padding:11px 0 11px 8px; border-bottom:1px solid var(--ms-line)}
.mx-heights thead th {font-size:12px;color:var(--muted);font-weight:400}
.mx-heights tbody th {text-align:left;padding-left:0}
.mx-heights tbody th:before {content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--mx-team);margin-right:6px}
.mx-stepper>div {flex:1}
.mx-stepper .mx-play {display:grid;place-items:center;color:var(--ink-strong);background:var(--ms-line)}
.mx-compare:only-child {grid-column:1/-1;width:min(760px,100%);margin:auto}
.mx-compare-row {padding:17px 0 21px;border-top:1px solid var(--ms-line)}
.mx-compare-row>div:first-child {display:grid;align-items:center;grid-template-columns:minmax(52px,auto) 1fr minmax(52px,auto);gap:6px}
.mx-compare-row span {text-align:center;color:var(--muted)}
.mx-compare-row b {font-size:15px;font-weight:550}
.mx-compare-row b:last-child {text-align:right}
.mx-pair-meter {margin-top:11px}
.mx-pair-meter>div {flex:1;background:var(--ms-line)}
.mx-pair-meter>div:first-child i {margin-left:auto}
.mx-toolbar .select-pill {width:min(340px,100%)}
.mx-finishes {display:flex;position:relative;overflow-x:auto;gap:1px;scrollbar-width:thin}
.mx-finishes button {flex:1;min-width:max-content; white-space:nowrap;background:none;display:flex;flex-direction:column;align-items:center;justify-content:end;gap:5px;padding:10px 4px 7px;min-height:86px;font-size:12px;border:0;color:var(--muted);border-bottom:2px solid var(--ms-line)}
.mx-finishes button[data-break=true] {border-left:1px dashed var(--muted);margin-left:4px}
.mx-finishes button i {position:relative;background:var(--mx-team);width:7px;border-radius:1px}
.mx-finishes button[data-goal=true] i:before {content:"";position:absolute;left:50%;top:-9px;transform:translateX(-50%);border-radius:50%;width:6px;height:6px;background:var(--mx-team)}
.mx-finishes button:hover,.mx-finishes button[aria-pressed=true] {color:var(--ink-strong);background:var(--ms-fill);border-color:var(--mx-team)}
.mx-sequences .mx-studio {margin-top:12px}
.mx-route button i {width:8px;height:8px;border-radius:50%;background:var(--mx-team)}
.mx-route button[data-shot-marker=true] i {width:13px;height:13px;box-shadow:0 0 0 1px var(--ink-strong)}
.mx-route button[data-future=true] {opacity:.4}
.mx-tagline {
  position:absolute;transform:translate(-50%,calc(-100% - 17px));z-index:2;
  background:var(--bg);color:var(--ink-strong);padding:4px 7px;border-radius:4px; font-size:12px;
  max-width:35%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;pointer-events:none;
}
.mx-tagline[data-below=true] {transform:translate(-50%,17px)}
.mx-stepper {text-align:center}
.mx-stepper button {font-size:25px;height:36px;width:36px;flex-shrink:0;background:var(--ms-fill);border:0;border-radius:50%;color:inherit}
.mx-stepper button:disabled {opacity:.4}
.mx-steps {overflow:auto;position:relative;scrollbar-width:thin}
.mx-steps button {min-height:45px;padding:7px 10px}
.mx-steps button[aria-pressed=true] {background:var(--ms-fill);box-shadow:inset 2px 0 var(--mx-team)}
.mx-steps button span {color:var(--muted);white-space:nowrap;font-size:12px}
.mx-steps button b {font-weight:500;flex:1;display:flex;align-items:center;gap:7px}
.mx-warning {padding:12px 0; border-top:1px solid var(--ms-line);margin-top:12px}
@media (max-width:970px) {
  .mx-steps {max-height:clamp(300px,38vw,584px)}
  .mx-studio {grid-template-columns:minmax(0,1fr);gap:16px}
  .mx-studio aside {border-top:1px solid var(--ms-line);padding-top:10px}
}
@media (max-width:640px) {
  .mx-studio header {gap:4px 10px}
  .mx-studio h2 {font-size:15px}
  .mx-kind,.mx-teams {gap:2px 12px}
  .mx-kind button,.mx-teams button {font-size:12px;min-height:36px}
  .mx-plot text {font-size:19px}
  .mx-plot .mx-tag {font-size:20px}
  .mx-finishes button {min-width:40px}
  .mx-teams {width:100%;gap:4px;justify-content:space-between}
  .mx-toolbar .mx-teams button {gap:3px}
  .mx-toolbar .mx-teams button:first-child {margin-right:2px}
  .mx-heights table {font-size:12px}
  .mx-toolbar .select-pill {width:100%}
  .mx-steps button {padding:8px 3px;gap:6px}
  .mx-steps button b,.mx-stepper,.mx-picked {font-size:12px}
  .mx-stepper,.mx-picked {gap:7px}
  .mx-defence button i {width:7px;height:7px}
}
`;
