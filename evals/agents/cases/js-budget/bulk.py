"""Gives the small copy of the repository the size a real one has: 42 more tables of the site with their service, test, texts and notes.
bulk.py [backend]: with `backend`, also the older migrations, worker modules and their tests. Runs in the repository, before its first commit."""
import json, re, sys
from datetime import date, timedelta
from pathlib import Path

F = Path("dashboard/frontend")
# component | French | English | figures, the first one sorts | what can go wrong
T = [x.split(" | ") for x in """AssistTable | Passeurs | Assists | assists keyPasses minutes | an assist on an own goal is counted
AttendanceTable | Affluences | Attendances | attendance capacity fillRate | a match behind closed doors counts as 0 in the average
AwayForm | Forme à l'extérieur | Away form | points goalsFor goalsAgainst | a match on neutral ground counts as away
BigChances | Grosses occasions | Big chances | created missed scored | a chance scored after VAR is counted twice
BookingRisk | Menaces de suspension | One booking away | yellows matches | a yellow card of the cup counts in the league
CleanSheets | Matchs sans encaisser | Clean sheets | cleanSheets saves minutes | the keeper who came on at 1–0 gets the clean sheet
CoachRecord | Bilan de l'entraîneur | Coach's record | wins draws losses | the interim's matches go to the new coach
ComebackTable | Points repris | Points won back | pointsWon timesBehind | a side that equalised twice is counted twice
CornerTable | Corners | Corners | corners goals xg | a corner replayed by the referee is counted twice
CrossTable | Centres | Crosses | crosses accurate assists | corners are counted as crosses
DefensiveLine | Hauteur de la défense | Defensive line | height offsides pressures | the keeper is counted in the line
DistanceTable | Distances parcourues | Distance covered | distance sprints topSpeed | metres and kilometres in the same column
DuelTable | Duels | Duels | won lost rate | a duel with two fouls has no winner and is dropped
ExpectedPoints | Points attendus | Expected points | xpts points diff | a match without xG counts as 0 expected points
FinishingTable | Réalisme | Finishing | diff goals xg | penalties inflate the first of the table
FoulTable | Fautes | Fouls | committed suffered cards | an advantage played is not a foul in one of the sources
GoalTiming | Buts par quart d'heure | Goals by quarter of an hour | goals conceded | a goal at 45+3 lands in the second half
HeadToHead | Confrontations | Head to head | wins draws goals | the matches under the club's former name are missing
HomeForm | Forme à domicile | Home form | points goalsFor goalsAgainst | a match moved to another ground is not at home
InjuryList | Blessés | Injuries | daysOut matchesMissed | a player who came back keeps his old date
InterceptionTable | Interceptions | Interceptions | interceptions recoveries minutes | figures per match for a player who comes on late
KeeperTable | Gardiens | Goalkeepers | prevented saves faced | own goals count against the keeper
LateGoals | Buts en fin de match | Late goals | goals points | extra time of the cup is counted
LineupChanges | Changements dans le onze | Changes to the line-up | changes players | the keeper of the cup makes two changes
LoanTable | Joueurs prêtés | Players on loan | minutes goals option | a loan ended in January is still shown
LongShots | Frappes de loin | Long shots | goals shots xg | the distance is in percent of the pitch in one source
MarketValues | Valeurs | Market values | value previous change | an old value is shown as today's
MinutesTable | Temps de jeu | Playing time | minutes starts bench | extra time makes more than 90 minutes per match
PassNetwork | Réseau de passes | Pass network | passes received progressive | a pair with one pass draws a line
PassTable | Passes | Passes | passes accurate progressive | throw-ins count as passes in one source
PenaltyTable | Penaltys | Penalties | scored missed saved | a shoot-out counts as penalties of the match
PossessionTable | Possession | Possession | possession passes field | the two sides do not add up to 100
PressingTable | Pressing | Pressing | ppda pressures high | a low figure is a strong press: the order is reversed
RecoveryDays | Jours de repos | Days of rest | days matches | the national teams' matches are missing
RefereeTable | Arbitres | Referees | yellows reds penalties | a second yellow is counted as a yellow and a red
SetPieces | Coups de pied arrêtés | Set pieces | goals xg shots | a penalty is counted as a set piece
SquadAge | Âge de l'effectif | Age of the squad | age players minutes | the average is not weighted by the minutes
SubstituteTable | Remplaçants | Substitutes | goals points minutes | a player who came on for the injured keeper
TackleTable | Tacles | Tackles | won tackles rate | a tackle followed by a foul is won
TicketPrices | Prix des places | Ticket prices | price category | the season ticket is divided by 17 matches in a league of 20
TravelTable | Déplacements | Journeys | kilometres hours | the distance is as the crow flies
XgTrend | xG sur dix matchs | xG over ten matches | xg conceded diff | a match without xG makes a hole in the line""".splitlines()]
kebab = lambda s: re.sub(r"(?<!^)([A-Z])", r"-\1", s).lower()
camel = lambda s: s[0].lower() + s[1:]


def service(name, keys, risk, i):
    a, last = keys[0], keys[-1]
    if i % 4 == 0:
        body = f"""export function {camel(name)}Rows(rows, limit = 20) {{
  return rows
    .filter((r) => r.{a} != null)
    .sort((x, y) => y.{a} - x.{a} || x.name.localeCompare(y.name))
    .slice(0, limit)
    .map((r, i) => ({{ rank: i + 1, name: r.name, cells: [{', '.join(f'r.{k}' for k in keys)}].map((v) => v ?? '–') }}));
}}"""
        test = f"""const rows = [{{ name: 'B', {a}: 2 }}, {{ name: 'A', {a}: 5 }}, {{ name: 'C', {a}: null }}];
test('highest first, nothing without a figure', () => assert.deepEqual({camel(name)}Rows(rows).map((r) => r.name), ['A', 'B']));
test('a missing cell is a dash', () => assert.equal({camel(name)}Rows(rows)[0].cells.at(-1), {'5' if len(keys) == 1 else "'–'"}));"""
    elif i % 4 == 1:
        body = f"""export function {camel(name)}Rows(rows, limit = 20) {{
  const total = rows.reduce((sum, r) => sum + (r.{a} ?? 0), 0);
  const share = (r) => (total ? Math.round((100 * (r.{a} ?? 0)) / total) : 0);
  return [...rows]
    .sort((x, y) => share(y) - share(x))
    .slice(0, limit)
    .map((r, i) => ({{ rank: i + 1, name: r.name, share: share(r), cells: [{', '.join(f'r.{k}' for k in keys)}].map((v) => v ?? '–') }}));
}}"""
        test = f"""const rows = [{{ name: 'B', {a}: 1 }}, {{ name: 'A', {a}: 3 }}];
test('the share of the total', () => assert.deepEqual({camel(name)}Rows(rows).map((r) => r.share), [75, 25]));
test('no figure at all', () => assert.equal({camel(name)}Rows([{{ name: 'A' }}])[0].share, 0));"""
    elif i % 4 == 2:
        body = f"""export function {camel(name)}Rows(rows, previous = [], limit = 20) {{
  const before = new Map(previous.map((r) => [r.name, r.{a}]));
  const change = (r) => (before.has(r.name) ? r.{a} - before.get(r.name) : null);
  return [...rows]
    .sort((x, y) => (y.{a} ?? -Infinity) - (x.{a} ?? -Infinity))
    .slice(0, limit)
    .map((r, i) => ({{ rank: i + 1, name: r.name, change: change(r), cells: [{', '.join(f'r.{k}' for k in keys)}].map((v) => v ?? '–') }}));
}}"""
        test = f"""test('the change since last season', () => assert.equal({camel(name)}Rows([{{ name: 'A', {a}: 7 }}], [{{ name: 'A', {a}: 4 }}])[0].change, 3));
test('a promoted club has no change', () => assert.equal({camel(name)}Rows([{{ name: 'A', {a}: 7 }}])[0].change, null));"""
    else:
        body = f"""export function {camel(name)}Rows(rows, limit = 20) {{
  const byName = new Map();
  for (const r of rows) {{
    const sum = byName.get(r.name) ?? {{ name: r.name, matches: 0, {', '.join(f'{k}: 0' for k in keys)} }};
    sum.matches += 1;
    for (const k of [{', '.join(repr(k) for k in keys)}]) sum[k] += r[k] ?? 0;
    byName.set(r.name, sum);
  }}
  return [...byName.values()]
    .sort((x, y) => y.{a} - x.{a})
    .slice(0, limit)
    .map((r, i) => ({{ rank: i + 1, name: r.name, matches: r.matches, cells: [{', '.join(f'r.{k}' for k in keys)}] }}));
}}"""
        test = f"""const rows = [{{ name: 'A', {a}: 2 }}, {{ name: 'A', {a}: 1 }}, {{ name: 'B', {a}: 4 }}];
test('the matches of a club are added up', () => assert.deepEqual({camel(name)}Rows(rows).map((r) => [r.name, r.matches, r.cells[0]]), [['B', 1, 4], ['A', 2, 3]]));"""
    return (f"// What can go wrong: {risk}.\n{body}\n",
            f"import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {{ {camel(name)}Rows }} from '../dashboard/frontend/src/services/{camel(name)}.js';\n\n{test}\n")


def component(name, keys, i):
    extra = {1: "\n            <td>{r.share} %</td>", 2: "\n            <td>{r.change ?? '–'}</td>", 3: "\n            <td>{r.matches}</td>"}.get(i % 4, "")
    return f"""import {{ t }} from '../services/i18n.js';
import {{ {camel(name)}Rows }} from '../services/{camel(name)}.js';

export function {name}({{ rows }}) {{
  return (
    <section className="{name.lower()}">
      <h2>{{t('{name}.title')}}</h2>
      <table>
        {{{camel(name)}Rows(rows).map((r) => (
          <tr key={{r.name}}>
            <td>{{r.rank}}</td>
            <th scope="row">{{r.name}}</th>{extra}
            {{r.cells.map((c, i) => (
              <td key={{i}}>{{c}}</td>
            ))}}
          </tr>
        ))}}
      </table>
    </section>
  );
}}
"""


texts, notes, modes = {"fr": {}, "en": {}}, [], []
for i, (name, fr, en, keys, risk) in enumerate(T):
    keys = keys.split(); s, t = service(name, keys, risk, i); k = kebab(name)
    (F / f"src/services/{camel(name)}.js").write_text(s); (F / f"src/components/{name}.jsx").write_text(component(name, keys, i)); Path(f"tests/{k}.test.mjs").write_text(t)
    texts["fr"][f"{name}.title"], texts["en"][f"{name}.title"] = fr, en
    day = date(2026, 12, 21) - timedelta(days=i * 2 + i % 3)
    notes.append(f"# {en} ({day.day} {day:%B} {day.year}, `claude/{k}`)\n\n- Goal: « {fr} » on the page of a club and of a competition.\n- Watch: {risk}.\n- Checks: site suite, `tests/{k}.test.mjs`.\n")
    modes.append(f"## {85 - i}. {en}\n\n- What can go wrong: {risk}\n- Test: `tests/{k}.test.mjs`\n")
for lang, new in texts.items():
    p = F / f"public/i18n/core/{lang}.json"; p.write_text(json.dumps({**json.loads(p.read_text()), **new}, ensure_ascii=False, separators=(",", ":")) + "\n")
p = Path("WORKLOG.md"); p.write_text(p.read_text().rstrip("\n") + "\n\n" + "\n".join(notes))
p = Path("docs/FAILURE_MODES_SITE.md"); p.write_text("\n".join(reversed(modes)) + "\n" + p.read_text())

if "backend" in sys.argv:
    exec((Path(__file__).with_name("bulk_backend.py")).read_text())
