# Matchs terminés jamais collectés : relevé du 23 décembre 2026

Lu sur l'API publique : les 69 compétitions des saisons 2026/2027 et 2026 (`/api/fixtures/season`), puis `/lineups`, `/events` et
`/players` de chacun des 86 matchs PitchAPI sans journée ni xG. Causes et règle : `docs/FAILURE_MODES_MISSED_MATCHES.md`.

Le lien avec le rattrapage : service `vega-v2-backfill` à 0 tâche, dernière ligne de son journal le 29 novembre 2026 à 01:25 UTC (`jobs=0`).

Non vérifié : les lignes `ops.family_state` et `ops.fetch_jobs` de ces matchs en production.

## 2. Bundesliga l_3hvsne : 9 matchs, rien de collecté

| Match | Date | Rencontre |
|---|---|---|
| `m_28eLDY` | 2026-08-07 | VfL Bochum 1848 0-1 Hertha BSC |
| `m_0wRFPN` | 2026-08-08 | 1. FC Magdeburg 1-6 Braunschweiger TSV Eintracht 1895 |
| `m_2lyz8f` | 2026-08-08 | VfL Wolfsburg 0-0 1. FC Kaiserslautern |
| `m_39xizi` | 2026-08-08 | SV Darmstadt 1898 2-2 Kieler SV Holstein 1900 |
| `m_3vzTX9` | 2026-08-08 | Karlsruher SC 2-1 DSC Arminia Bielefeld |
| `m_4FTam0` | 2026-08-08 | 1. FC Heidenheim 1846 4-3 VfL Osnabrück |
| `m_1uhveG` | 2026-08-09 | FC Energie Cottbus 3-1 Hannoverscher Sportverein 1896 |
| `m_2J85LY` | 2026-08-09 | 1. FC Nürnberg 3-0 SG Dynamo Dresden |
| `m_3gLIXq` | 2026-08-09 | FC St. Pauli 1-1 SpVgg Greuther Fürth |

## Besta deild l_1TTHxD : 3 matchs, détails venus d'une autre source, page du match jamais lue

| Match | Date | Rencontre |
|---|---|---|
| `m_30wyrI` | 2026-04-17 | KA Akureyri 0-2 Víkingur Reykjavík |
| `m_3ZTtUX` | 2026-05-17 | ÍB Vestmannaeyja 0-2 Víkingur Reykjavík |
| `m_0X27Pl` | 2026-07-02 | Víkingur Reykjavík 3-2 KA Akureyri |

## Eliteserien l_0uqFK8 : 40 matchs, détails venus d'une autre source, page du match jamais lue

| Match | Date | Rencontre |
|---|---|---|
| `m_0CtLrV` | 2026-07-11 | Fredrikstad FK 0-2 Lillestrøm SK |
| `m_1Zas4E` | 2026-07-11 | Aalesunds FK 2-2 Molde FK |
| `m_42DHH6` | 2026-07-11 | Tromsø IL 4-0 Vålerenga Fotball |
| `m_0dBY8E` | 2026-07-12 | Sarpsborg 08 FF 1-0 Viking FK |
| `m_1J49Yp` | 2026-07-12 | Sandefjord Fotball 2-2 Hamarkameratene Fotball |
| `m_3PbROF` | 2026-07-12 | KFUM Fotball 0-2 FK Bodø / Glimt |
| `m_3RJ0xZ` | 2026-07-12 | SK Brann 2-1 IK Start |
| `m_3Zxycu` | 2026-07-12 | Rosenborg BK 3-0 Kristiansund BK |
| `m_3IUPZT` | 2026-07-16 | Vålerenga Fotball 6-1 Aalesunds FK |
| `m_2bAoJg` | 2026-07-17 | FK Bodø / Glimt 1-0 Fredrikstad FK |
| `m_0IR0Pg` | 2026-07-18 | Lillestrøm SK 2-1 KFUM Fotball |
| `m_1BXXUZ` | 2026-07-18 | Molde FK 1-2 SK Brann |
| `m_1SC2UV` | 2026-07-18 | Viking FK 2-1 Sandefjord Fotball |
| `m_1riPzj` | 2026-07-18 | IK Start 0-3 Rosenborg BK |
| `m_34I4I5` | 2026-07-18 | Kristiansund BK 0-0 Sarpsborg 08 FF |
| `m_3bLxxL` | 2026-07-18 | Hamarkameratene Fotball 1-4 Tromsø IL |
| `m_3QRAcJ` | 2026-07-22 | Lillestrøm SK 1-2 Viking FK |
| `m_3nezKg` | 2026-07-22 | FK Bodø / Glimt 3-0 Hamarkameratene Fotball |
| `m_07NnCG` | 2026-07-25 | Kristiansund BK 1-2 IK Start |
| `m_07xfDQ` | 2026-07-26 | Sarpsborg 08 FF 1-0 Hamarkameratene Fotball |
| `m_2c3edA` | 2026-07-26 | Aalesunds FK 1-1 Viking FK |
| `m_3JEWZo` | 2026-07-26 | Sandefjord Fotball 0-3 FK Bodø / Glimt |
| `m_3aiprs` | 2026-07-26 | KFUM Fotball 2-4 Molde FK |
| `m_3dmMxp` | 2026-07-26 | SK Brann 2-3 Vålerenga Fotball |
| `m_19Bt1d` | 2026-07-27 | Rosenborg BK 4-0 Fredrikstad FK |
| `m_1IZWOn` | 2026-07-31 | FK Bodø / Glimt 4-0 Lillestrøm SK |
| `m_1d22Yo` | 2026-07-31 | Vålerenga Fotball 0-3 Hamarkameratene Fotball |
| `m_1zb3qq` | 2026-08-01 | IK Start 0-3 Viking FK |
| `m_4QlMI8` | 2026-08-01 | Fredrikstad FK 1-0 Sandefjord Fotball |
| `m_1Wg29h` | 2026-08-02 | KFUM Fotball 2-1 Kristiansund BK |
| `m_2sv1fe` | 2026-08-02 | Aalesunds FK 2-6 Tromsø IL |
| `m_3E9bEy` | 2026-08-02 | Molde FK 3-3 Sarpsborg 08 FF |
| `m_48HLh6` | 2026-08-02 | SK Brann 3-2 Rosenborg BK |
| `m_3mu3ZC` | 2026-08-07 | Sandefjord Fotball 0-1 KFUM Fotball |
| `m_00gasS` | 2026-08-08 | Viking FK 2-1 Sarpsborg 08 FF |
| `m_0GBjs1` | 2026-08-08 | IK Start 0-1 Fredrikstad FK |
| `m_1YAkOb` | 2026-08-08 | Vålerenga Fotball 1-2 FK Bodø / Glimt |
| `m_26HdUz` | 2026-08-09 | Hamarkameratene Fotball 1-1 Aalesunds FK |
| `m_2baPXA` | 2026-08-09 | Kristiansund BK 2-1 Molde FK |
| `m_4g8gQ1` | 2026-08-09 | Lillestrøm SK 0-2 Rosenborg BK |

## Ligue 2 l_0275VP : 9 matchs, rien de collecté

| Match | Date | Rencontre |
|---|---|---|
| `m_12vFtf` | 2026-08-08 | Rodez Aveyron Football 3-1 Stade Lavallois Mayenne FC |
| `m_1HHDDn` | 2026-08-08 | Montpellier HSC 1-1 Dijon FCO |
| `m_1Z2J7v` | 2026-08-08 | US du Littoral de Dunkerque 4-2 Grenoble Foot 38 |
| `m_2pQLRD` | 2026-08-08 | FC Sochaux Montbéliard 0-3 AS Saint-Étienne |
| `m_2zuec4` | 2026-08-08 | US Boulogne CO 0-0 AS Nancy-Lorraine |
| `m_38RVWW` | 2026-08-08 | Pau FC 0-1 FC Annecy |
| `m_3tvUKp` | 2026-08-08 | FC Nantes 0-1 Red Star FC |
| `m_4Ez7UD` | 2026-08-08 | FC Metz 2-1 En Avant Guingamp |
| `m_4IrDou` | 2026-08-08 | Clermont Foot 63 0-0 Stade de Reims |

## Premier League l_2Mh0jT : 23 matchs, rien de collecté

| Match | Date | Rencontre |
|---|---|---|
| `m_4IJLaZ` | 2026-07-24 | CSKA Moscow 2-1 Baltika |
| `m_0ryIdY` | 2026-07-25 | Akron Togliatti 0-5 FK Zenit St. Petersburg |
| `m_0uJ6im` | 2026-07-25 | Fakel 1-2 Dynamo Makhachkala |
| `m_1Ey0ux` | 2026-07-25 | FK Spartak Moskva 3-0 Rodina |
| `m_3XETca` | 2026-07-25 | Dynamo Moscow 0-0 Krylya Sovetov Samara |
| `m_1syZBX` | 2026-07-26 | FK Lokomotiv Moskva 1-1 FK Akhmat |
| `m_4KmqdH` | 2026-07-26 | Rubin Kazan 1-3 FC Krasnodar |
| `m_4QclGJ` | 2026-07-26 | FC Orenburg 2-1 FC Rostov |
| `m_0LkBOG` | 2026-07-31 | Rodina 2-4 FC Rostov |
| `m_1meBKd` | 2026-08-01 | Dynamo Makhachkala 2-1 FK Lokomotiv Moskva |
| `m_38PGyc` | 2026-08-01 | CSKA Moscow 1-1 Krylya Sovetov Samara |
| `m_4bBa8C` | 2026-08-01 | Akron Togliatti 1-2 Rubin Kazan |
| `m_4fUABt` | 2026-08-01 | Baltika 2-1 Dynamo Moscow |
| `m_0IYlDf` | 2026-08-02 | FK Akhmat 1-2 FK Spartak Moskva |
| `m_0PFUQ9` | 2026-08-02 | FC Krasnodar 3-2 Fakel |
| `m_1lH8pd` | 2026-08-02 | FC Orenburg 0-3 FK Zenit St. Petersburg |
| `m_0PtHEh` | 2026-08-08 | FK Lokomotiv Moskva 0-0 Akron Togliatti |
| `m_2RE04n` | 2026-08-08 | CSKA Moscow 0-0 FC Rostov |
| `m_2aYScQ` | 2026-08-08 | Krylya Sovetov Samara 0-2 Baltika |
| `m_0blVu7` | 2026-08-09 | FK Zenit St. Petersburg 1-2 Rodina |
| `m_0sGsaK` | 2026-08-09 | Rubin Kazan 1-1 FC Orenburg |
| `m_0yASIL` | 2026-08-09 | Dynamo Moscow 3-1 Dynamo Makhachkala |
| `m_1pnt9u` | 2026-08-09 | FK Spartak Moskva 1-2 FC Krasnodar |

## Serie B l_3qUkB8 : 2 matchs, détails venus d'une autre source, page du match jamais lue

| Match | Date | Rencontre |
|---|---|---|
| `m_06mATW` | 2026-11-22 | Criciúma EC 1-0 Fortaleza EC |
| `m_1kDnjB` | 2026-11-22 | Atlético Goianiense 1-1 Vila Nova |

## Contrôle après le déploiement

Le nombre de matchs complets doit passer de 45 à 86 (relevé du 23 décembre : 45 / 86).

```js
// Combien des matchs de matchs.csv ont leurs compositions, événements et joueurs: node verifier.mjs [origine de l'API]
import { readFileSync } from "node:fs";
const api = process.argv[2] || "https://dngp6kh9jx2bl.cloudfront.net";
const ids = [...readFileSync("EVIDENCE.md", "utf8").matchAll(/^\| `(m_\w+)`/gm)].map((found) => found[1]);
const missing = [];
for (const id of ids) {
  const codes = await Promise.all(["lineups", "events", "players"].map(async (family) => (await fetch(`${api}/api/matches/${id}/${family}`)).status));
  if (codes.some((code) => code !== 200)) missing.push(`${id} ${codes.join("/")}`);
}
console.log(`${ids.length - missing.length} / ${ids.length} matchs complets`);
if (missing.length) console.log(missing.join("\n"));
```
