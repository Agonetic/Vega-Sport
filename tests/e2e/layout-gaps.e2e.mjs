// No column stops well short of its neighbour (docs/FAILURE_MODES_TOOLS.md § 10), on real data.
//   node tests/e2e/layout-gaps.e2e.mjs [origin] [width] [group,group…]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3313", width = "1440", groups = ""] = process.argv.slice(2), Q = "season=2026%2F2027&focus=europe";
const J=`/joueurs?${Q}`,C=`/clubs?${Q}`,M=`/matchs?${Q}`,N=`/nations?${Q}`,K=`${C}&id=t_1cpjqO&clubView=`,P=`${J}&id=p_217YMB&playerView=`,A=`${M}&id=m_2ATpSk&competition=l_0bfbkO&view=`,V=`${M}&id=m_38RvUl&competition=l_4WFCIZ&preview=`;
const PAGES={tools:{pepites:`${J}&playersView=finds`,pepitesM:`${J}&playersView=finds&poste=M&moins=300`,comparer:`${J}&playersView=compare`,comparer1:`${J}&duel=p_217YMB`,duel:`${J}&duel=p_217YMB,p_0pG7uM`,styles:`${C}&clubsView=styles`,recruter:K+"signing",precision:`${M}&tab=record`,attaquer:V+"bench",attaquerJoue:A+"analyses#bench"},
analyses:{fiabilite:P+"reliability",niveau:P+"analysis",merites:K+"analysis",evolution:K+"evolution",tournants:A+"analyses",jour:`${M}&dayView=analysis&day=2026-12-20`,nationA:`${N}&id=t_2ysHaw&nationView=analysis`,avantA:V+"analysis",menace:A+"analyses#threat",occasions:A+"analyses#chances"},
joueur:Object.fromEntries(["overview","games","stats","advanced","physical","compare","similar","evolution"].map(k=>["j-"+k,P+k])),
club:Object.fromEntries(["overview","stats","style","matches","squad","compare","similar","info"].map(k=>["c-"+k,K+k])),
match:{resume:A+"summary",compos:A+"lineups",statsM:A+"stats",classement:A+"standings",reseaux:A+"analyses#passes",impact:A+"analyses#impact",zones:A+"analyses#zones",pressing:A+"analyses#pressing",sequences:A+"analyses#sequences",momentum:A+"analyses#momentum",modeles:A+"analyses#models",pronostic:V+"overview",joueursV:V+"players",style:V+"style",historique:V+"history",enjeu:V+"stakes"},
listes:{accueil:`/?${Q}`,joueurs:J,remplacant:`${J}&playersView=replace`,clubs:C,opposition:`${C}&clubsView=opposition&teamA=t_1cpjqO&teamB=t_4NZcri`,calendrier:M,ligue:`/competitions?${Q}&id=l_3FJFUl`,nations:N,nation:`${N}&id=t_2ysHaw`,power:"/power-ranking?tab=players",ballon:`/classement-joueurs?${Q}`,archives:"/archives",connexion:"/connexion"}};

/** In the page: the rows of columns whose content ends over 60 px apart. */
const measure=()=>{const out=[],seen=new Set();const vis=n=>{const s=getComputedStyle(n);return s.display!=="none"&&s.visibility!=="hidden"&&s.position!=="absolute"&&s.position!=="fixed"&&n.getClientRects().length};
 // the lowest thing really drawn in a box
 const clip=(k,n)=>{let c=Infinity;for(let a=k.nodeType===3?k.parentElement:k;a&&a!==n.parentElement;a=a.parentElement){const o=getComputedStyle(a);if(o.overflowY!=="visible"&&(a!==k||k.nodeType===3))c=Math.min(c,a.getBoundingClientRect().bottom)}return c};
 const low=n=>{let m=-1;const add=(k,b)=>{m=Math.max(m,Math.min(b,clip(k,n)))};const w=document.createTreeWalker(n,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);let k=n;while(k){if(k.nodeType===3){if(k.data.trim()&&vis(k.parentElement)){const r=document.createRange();r.selectNodeContents(k);const q=r.getBoundingClientRect();if(q.width)add(k,q.bottom)}}else if(["IMG","SVG","CANVAS","INPUT","BUTTON","VIDEO"].includes(k.tagName.toUpperCase())){const q=k.getBoundingClientRect();if(q.width>4)add(k,q.bottom)}else{const s=getComputedStyle(k);if(k!==n&&s.backgroundColor!=="rgba(0, 0, 0, 0)"&&k.clientWidth>20&&k.clientHeight>14)add(k,k.getBoundingClientRect().bottom)}k=w.nextNode()}return m};
 for(const g of document.querySelectorAll("main *")){const s=getComputedStyle(g);if(!/grid|flex/.test(s.display)||!vis(g))continue;const kids=[...g.children].filter(vis);if(kids.length<2||g.clientHeight<220)continue;
  const box=g.getBoundingClientRect();const boxes=kids.map(k=>({k,r:k.getBoundingClientRect()})).filter(x=>x.r.width>170&&(s.overflowX==="visible"||x.r.left<box.right-4));const rows=[];for(const x of boxes){const row=rows.find(r=>Math.abs(r[0].r.top-x.r.top)<40&&r.every(o=>o.r.right<=x.r.left+4||o.r.left>=x.r.right-4));row?row.push(x):rows.push([x])}
  for(const row of rows){if(row.length<2)continue;const lows=row.map(x=>low(x.k)),top=Math.max(...lows);row.forEach((x,i)=>{const gap=Math.round(top-lows[i]);if(lows[i]>0&&gap>60&&x.r.width*gap>22000){const key=Math.round(x.r.left)+"|"+Math.round(lows[i]);if(!seen.has(key)){seen.add(key);out.push({gap,w:Math.round(x.r.width),at:(x.k.id||x.k.querySelector("[id]")?.id||x.k.className||x.k.tagName).toString().slice(0,40),in:(g.id||g.className||g.tagName).toString().slice(0,40),txt:(x.k.querySelector("h2,h3,strong")?.innerText||"").slice(0,40)})}}})}}
 return out};

const list = Object.entries(PAGES).filter(([group]) => !groups || groups.split(",").includes(group)).flatMap(([, pages]) => Object.entries(pages));
assert.ok(list.length, `No pages selected for ${groups}`);
const browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: +width, height: 900 }, locale: "fr", colorScheme: "dark" }), found = [], unread = [];
await context.addCookies([{ name: "vega.lang", value: "fr", url: root }]);
await context.addInitScript(() => localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() })));
const total = list.length;
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let next; (next = list.shift()); ) {
    const [name, path] = next, page = await context.newPage();
    try {
      const response = await page.goto(root + path, { waitUntil: "domcontentloaded" });
      assert.ok(response?.ok(), `${path} returned ${response?.status() ?? "no document"}`);
      await page.waitForLoadState("networkidle", { timeout: 9000 }).catch(() => {});
      await page.waitForFunction(() => {
        const main = document.querySelector("main");
        return main?.offsetWidth && main.offsetHeight && main.innerText.trim() &&
          !document.querySelector("main .skeleton, main [data-page-loading], main .tool-failed");
      }, null, { timeout: 9000 });
      await page.waitForTimeout(900);
      for (const g of await page.evaluate(measure)) found.push(`${name}: ${g.gap} px under « ${g.txt || g.at} », ${g.w} px wide`);
    } catch (error) {
      unread.push(`${name}: ${error.message.slice(0, 120)}`);
    }
    await page.close();
  }
}));
await browser.close();
assert.deepEqual(unread, [], "every page is read");
assert.deepEqual(found, [], `${width} px`);
console.log(`ok ${width} px, ${total} pages`);
