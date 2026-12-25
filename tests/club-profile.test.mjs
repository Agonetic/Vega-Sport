import test from "node:test";
import assert from "node:assert/strict";
import { loadClubFacts } from "../dashboard/frontend/src/services/club-facts.js";
import { resolveClubIdentity } from "../dashboard/frontend/src/services/wikidata-club-identity.js";
import { fetchWikidataClub } from "../dashboard/frontend/src/services/wikidata-club.js";

test("club facts use the latest completed lineup and the latest home venue", async () => {
  const matches = [
    {
      id: "m_old",
      status: "finished",
      date: "2026-09-01",
      home: { id: "club" },
      away: { id: "other" },
    },
    {
      id: "m_new",
      status: "finished",
      date: "2026-10-01",
      home: { id: "other" },
      away: { id: "club" },
    },
    {
      id: "m_future",
      status: "upcoming",
      date: "2026-12-01",
      home: { id: "club" },
      away: { id: "other" },
    },
  ];
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.includes("club-facts?club=club"))
      return Response.json({ coach: { name: "Coach" }, stadium: "Stade" });
    if (url.includes("m_new/lineups"))
      return Response.json({
        data: { away_team: { id: "club" }, away: { coach: { name: "Coach" } } },
      });
    if (url.endsWith("m_old"))
      return Response.json({
        data: { home_team: { id: "club" }, stadium: "Stade" },
      });
    if (url.includes("coach-portrait?name=Coach"))
      return Response.json({
        name: "Coach",
        photo: {
          url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/coach.jpg",
        },
      });
    throw Error("Unexpected request " + url);
  };
  const result = await loadClubFacts("club", matches, fetcher);
  assert.equal(result.observedCoach.name, "Coach");
  assert.equal(result.observedCoach.date, "2026-10-01");
  assert.equal(result.observedStadium.name, "Stade");
  assert.equal(result.wiki.coach.name, "Coach");
  assert.ok(result.coachPhoto.url.endsWith("coach.jpg"));
  assert.equal(calls.length, 4);
});

test("observed coach photo is accepted only for the displayed coach", async () => {
  const matches = [
    {
      id: "m_1",
      status: "finished",
      date: "2026-10-30",
      home: { id: "club" },
      away: { id: "other" },
    },
  ];
  const fetcher = async (url) => {
    if (url.includes("club-facts")) return Response.json({}, { status: 404 });
    if (url.includes("lineups"))
      return Response.json({
        data: {
          home_team: { id: "club" },
          home: { coach: { name: "Didier Digard" } },
        },
      });
    if (url.includes("coach-portrait"))
      return Response.json({ name: "Someone Else", photo: { url: "wrong" } });
    return Response.json({ data: {} });
  };
  const result = await loadClubFacts("club", matches, fetcher);
  assert.equal(result.observedCoach.name, "Didier Digard");
  assert.equal(result.coachPhoto, null);
});

test("a club without facts and a mismatched team does not assign another team's coach", async () => {
  const matches = [
    {
      id: "m_1",
      status: "finished",
      date: "2026-10-01",
      home: { id: "club" },
      away: { id: "other" },
    },
  ];
  const fetcher = async (url) =>
    url.includes("club-facts")
      ? Response.json({}, { status: 404 })
      : url.includes("lineups")
        ? Response.json({
            data: {
              home_team: { id: "other" },
              home: { coach: { name: "Wrong" } },
            },
          })
        : Response.json({
            data: { home_team: { id: "other" }, stadium: "Wrong" },
          });
  const result = await loadClubFacts("club", matches, fetcher);
  assert.equal(result.wiki, null);
  assert.equal(result.observedCoach, null);
  assert.equal(result.observedStadium, null);
});

test("Wikidata identity, temporal selection and Commons credits are preserved", async () => {
  let query, imageQuery;
  const fetcher = async (url) => {
    if (url.startsWith("https://query.wikidata.org/")) {
      query = new URL(url).searchParams.get("query");
      const value = (v) => ({ value: v });
      const row = {
        club: value("http://www.wikidata.org/entity/Q1543"),
        stadium: value("http://www.wikidata.org/entity/Q133566"),
        stadiumLabel: value("stade Giuseppe-Meazza"),
        stadiumAlias: value("San Siro"),
        coach: value("http://www.wikidata.org/entity/Q1"),
        coachLabel: value("Coach"),
        coachStart: value("2026-06-01T00:00:00Z"),
        image: value(
          "http://commons.wikimedia.org/wiki/Special:FilePath/Coach.jpg",
        ),
        founded: value("1899-01-01T00:00:00Z"),
      };
      return Response.json({ results: { bindings: [row, row] } });
    }
    imageQuery = new URL(url).searchParams;
    return Response.json({
      query: {
        pages: {
          1: {
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Coach.jpg",
                thumburl:
                  "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Coach.jpg/320px-Coach.jpg",
                descriptionurl:
                  "https://commons.wikimedia.org/wiki/File:Coach.jpg",
                extmetadata: {
                  Artist: { value: "<b>Photographer</b>" },
                  LicenseShortName: { value: "CC BY 3.0" },
                },
              },
            ],
          },
        },
      },
    });
  };
  const result = await fetchWikidataClub("50058", {
    fetcher,
    now: () => new Date("2026-11-02T00:00:00Z"),
  });
  assert.match(query, /wdt:P7361 "50058"/);
  assert.match(query, /pq:P582/);
  assert.equal(result.stadiumAlias, "San Siro");
  assert.equal(result.stadiumId, "Q133566");
  assert.equal(result.coach.name, "Coach");
  assert.equal(imageQuery.get("iiurlwidth"), "320");
  assert.match(
    result.coach.photo.url,
    /^https:\/\/upload\.wikimedia\.org\/.*\/320px-Coach\.jpg$/,
  );
  assert.equal(result.coach.photo.author, "Photographer");
  assert.equal(result.coach.photo.license, "CC BY 3.0");
  assert.equal(result.founded, "1899");
  await assert.rejects(fetchWikidataClub('1" } UNION {', { fetcher }));
});

test("ambiguous undated coaches are not presented as a current coach", async () => {
  const v = (x) => ({ value: x });
  const base = { club: v("http://www.wikidata.org/entity/Q1") };
  const fetcher = async () =>
    Response.json({
      results: {
        bindings: [
          { ...base, coach: v("c1"), coachLabel: v("One") },
          { ...base, coach: v("c2"), coachLabel: v("Two") },
        ],
      },
    });
  const result = await fetchWikidataClub("1", { fetcher });
  assert.equal(result.coach, null);
});

test("name fallback accepts only one exact football-club identity in the right country", async () => {
  const claim = (id) => ({
    rank: "normal",
    mainsnak: { datavalue: { value: { id } } },
  });
  const fetcher = async (url) =>
    new URL(url).searchParams.get("action") === "wbsearchentities"
      ? Response.json({
          search: [
            { id: "Q1", match: { text: "Fortuna Köln" } },
            { id: "Q2", match: { text: "Fortuna Köln" } },
            { id: "Q3", match: { text: "Fortuna Köln II" } },
          ],
        })
      : Response.json({
          entities: {
            Q1: { claims: { P31: [claim("Q476028")], P17: [claim("Q183")] } },
            Q2: { claims: { P31: [claim("Q15944511")], P17: [claim("Q183")] } },
            Q3: { claims: { P31: [claim("Q476028")], P17: [claim("Q183")] } },
          },
        });
  assert.equal(await resolveClubIdentity("Fortuna Köln", "GER", fetcher), "Q1");
  assert.equal(await resolveClubIdentity("Fortuna Köln", "FRA", fetcher), null);
  assert.equal(await resolveClubIdentity("Fortuna Köln", "INT", fetcher), null);
});

test("name fallback declines an ambiguous same-country club", async () => {
  const claim = (id) => ({
    rank: "normal",
    mainsnak: { datavalue: { value: { id } } },
  });
  const fetcher = async (url) =>
    new URL(url).searchParams.get("action") === "wbsearchentities"
      ? Response.json({
          search: [
            { id: "Q1", match: { text: "Club" } },
            { id: "Q2", match: { text: "Club" } },
          ],
        })
      : Response.json({
          entities: {
            Q1: { claims: { P31: [claim("Q476028")], P17: [claim("Q142")] } },
            Q2: { claims: { P31: [claim("Q476028")], P17: [claim("Q142")] } },
          },
        });
  assert.equal(await resolveClubIdentity("Club", "FRA", fetcher), null);
});
