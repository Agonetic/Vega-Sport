"""Read a player's sourced honours, for the worker (backend/vega/sources/honours.py).

Only join a PitchAPI player to Wikidata when the name and an observed team
identify exactly one footballer. The Wikipedia honours section is an incomplete
source, so an empty or unavailable section must never be interpreted as zero.
"""

import json
import re
import unicodedata
from calendar import monthrange
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


USER_AGENT = "StatArena/1.0 (https://github.com/OrionQuantPlatform/STATARENA)"
WIKIDATA = "https://www.wikidata.org/w/api.php"
WIKIPEDIA = "https://en.wikipedia.org/w/api.php"
SEASON = re.compile(r"\b(?:18|19|20)\d{2}(?:\s*[–—−/-]\s*(?:\d{4}|\d{2}))?\b")
PLACEMENT = re.compile(r"\b(?:runner[ -]?up|runners[ -]?up|second place|third place|silver medal|bronze medal)\b", re.I)
IGNORED_AWARD = re.compile(
    r"\b(?:man of the match|player of the match|player of the (?:month|week)|"
    r"team of the (?:year|season|month|week)|squad of the (?:year|season)|"
    r"goal of the (?:month|week)|team of the tournament|dream team|world team|world xi|world 11)\b",
    re.I,
)


def api(url, **params):
    params.setdefault("format", "json")
    request = Request(url + "?" + urlencode(params), headers={"User-Agent": USER_AGENT})
    with urlopen(request, timeout=20) as response:
        result = json.load(response)
    if "error" in result:
        raise ValueError("MediaWiki API error: " + str(result["error"].get("code")))
    return result


def normalized(value):
    value = unicodedata.normalize("NFKD", value or "")
    value = "".join(ch for ch in value if not unicodedata.combining(ch)).casefold()
    return re.sub(r"[^a-z0-9]+", " ", value).strip()


def team_names(value):
    name = normalized(value)
    # Common club suffixes vary by language; never discard a distinctive word.
    stripped = re.sub(r"(?:\s+(?:f c|fc|c f|cf|a f c|afc))+$", "", name).strip()
    return {name, stripped} - {""}


def names(entity):
    labels = [item.get("value", "") for item in entity.get("labels", {}).values()]
    aliases = [item.get("value", "") for group in entity.get("aliases", {}).values() for item in group]
    return labels + aliases


def value_id(statement):
    return statement.get("mainsnak", {}).get("datavalue", {}).get("value", {}).get("id")


def qualifier_date(statement, prop):
    values = statement.get("qualifiers", {}).get(prop, [])
    dates = []
    for item in values:
        value = item.get("datavalue", {}).get("value", {})
        match = re.match(r"^\+(\d{4})-(\d{2})-(\d{2})", value.get("time", ""))
        if not match:
            continue
        year, month, day = map(int, match.groups())
        if not month:
            month = 1 if prop == "P580" else 12
        if not day:
            day = 1 if prop == "P580" else monthrange(year, month)[1]
        dates.append(f"{year:04d}-{month:02d}-{day:02d}")
    return dates


def overlaps(statement, day):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day or ""):
        return True
    starts, ends = qualifier_date(statement, "P580"), qualifier_date(statement, "P582")
    return not ((starts and min(starts) > day) or (ends and max(ends) < day))


def entities(ids, props="labels|aliases|claims|sitelinks"):
    if not ids:
        return {}
    result = {}
    for start in range(0, len(ids), 50):
        result.update(api(WIKIDATA, action="wbgetentities", ids="|".join(ids[start:start + 50]),
                          props=props, languages="en|fr|es|de|it|pt").get("entities", {}))
    return result


def resolve_player(name, observations):
    """Return a unique Wikidata entity, or None when the join is ambiguous."""
    result = api(WIKIDATA, action="wbsearchentities", search=name, language="en", type="item", limit=50)
    search = result.get("search", [])
    if len(search) >= 50:
        return None
    ids = [row["id"] for row in search if re.fullmatch(r"Q[1-9]\d*", row.get("id", ""))]
    candidates = entities(ids)
    exact = {qid: entity for qid, entity in candidates.items()
             if normalized(name) in {normalized(n) for n in names(entity)}
             and any(value_id(s) == "Q5" and s.get("rank") != "deprecated" for s in entity.get("claims", {}).get("P31", []))
             and entity.get("sitelinks", {}).get("enwiki", {}).get("title")}
    team_ids = sorted({value_id(s) for entity in exact.values()
                       for s in entity.get("claims", {}).get("P54", [])
                       if s.get("rank") != "deprecated" and value_id(s)})
    teams = entities(team_ids, props="labels|aliases")
    matched = []
    for qid, entity in exact.items():
        for statement in entity.get("claims", {}).get("P54", []):
            if statement.get("rank") == "deprecated":
                continue
            team = teams.get(value_id(statement), {})
            variants = set().union(*(team_names(n) for n in names(team))) if team else set()
            if any(team_names(item["team"]) & variants and overlaps(statement, item.get("date")) for item in observations):
                matched.append((qid, entity))
                break
    return matched[0] if len(matched) == 1 else None


class HonoursHTML(HTMLParser):
    """Read top-level award lists and their team/individual headings."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.section = None
        self.in_paragraph = False
        self.in_bold = False
        self.heading = []
        self.item = None
        self.list_depth = 0
        self.suppressed = 0
        self.items = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if self.suppressed:
            self.suppressed += 1
            return
        if tag in ("sup", "style", "script") or "mw-editsection" in attrs.get("class", ""):
            self.suppressed = 1
            return
        if tag == "p" and self.list_depth == 0:
            self.in_paragraph, self.heading = True, []
        elif tag in ("b", "strong") and self.in_paragraph:
            self.in_bold = True
        elif tag == "ul":
            self.list_depth += 1
        elif tag == "li" and self.list_depth == 1:
            self.item = []

    def handle_endtag(self, tag):
        if self.suppressed:
            self.suppressed -= 1
            return
        if tag in ("b", "strong"):
            self.in_bold = False
        elif tag == "p" and self.in_paragraph:
            heading = " ".join("".join(self.heading).split()).strip(" :")
            if heading:
                self.section = heading
            self.in_paragraph = False
        elif tag == "li" and self.list_depth == 1 and self.item is not None:
            self.items.append((self.section, " ".join("".join(self.item).split())))
            self.item = None
        elif tag == "ul":
            self.list_depth = max(0, self.list_depth - 1)

    def handle_data(self, text):
        if self.suppressed:
            return
        if self.in_bold and self.in_paragraph:
            self.heading.append(text)
        if self.item is not None and self.list_depth == 1:
            self.item.append(text)


def parse_honours(html):
    parser = HonoursHTML()
    parser.feed(html)
    rows = []
    for team, item in parser.items:
        if not team or ":" not in item:
            continue
        if re.search(r"\b(?:orders|decorations|honorific|honorary degrees)\b", normalized(team)):
            continue
        name, seasons_text = (part.strip() for part in item.split(":", 1))
        if not name or PLACEMENT.search(name):
            continue
        # A list may contain winners and runners-up in the same bullet.
        seasons_text = re.split(r";\s*(?:runner[ -]?up|runners[ -]?up|second place|third place|silver medal|bronze medal)\s*:", seasons_text, flags=re.I)[0]
        individual = normalized(team) in {"individual", "individual awards", "individual honours"}
        if individual and IGNORED_AWARD.search(name):
            continue
        seasons = []
        for value in SEASON.findall(seasons_text):
            season = re.sub(r"\s*[—−/-]\s*", "–", value).replace(" ", "")
            full = re.fullmatch(r"(\d{4})–(\d{4})", season)
            if full and int(full.group(2)) == int(full.group(1)) + 1:
                season = full.group(1) + "–" + full.group(2)[-2:]
            if season not in seasons:
                seasons.append(season)
        if seasons:
            rows.append({"name": name, "team": None if individual else team,
                         "category": "individual" if individual else "team", "seasons": seasons})
    return rows


def collect_player(name, observations):
    identity = resolve_player(name, observations)
    if not identity:
        return None
    qid, entity = identity
    title = entity["sitelinks"]["enwiki"]["title"]
    info = api(WIKIPEDIA, action="parse", page=title, prop="sections")
    section = next((s for s in info.get("parse", {}).get("sections", [])
                    if re.fullmatch(r"hono[u]?rs", s.get("line", ""), re.I)), None)
    if not section:
        return None
    parsed = api(WIKIPEDIA, action="parse", page=title, section=section["index"], prop="text|revid").get("parse", {})
    rows = parse_honours(parsed.get("text", {}).get("*", ""))
    if not rows:
        return None
    return {"available": True, "source": "Wikipédia", "identitySourceUrl": "https://www.wikidata.org/wiki/" + qid,
            "sourceUrl": "https://en.wikipedia.org/w/index.php?title=" + quote(title.replace(" ", "_"))
                         + "&oldid=" + str(parsed.get("revid")) + "#Honours",
            "revision": parsed.get("revid"), "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "honours": rows}
