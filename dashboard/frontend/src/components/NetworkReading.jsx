import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Media } from "./UI.jsx";
import Icon from "./Icon.jsx";

const percent = (value, total) =>
  total ? `${number((100 * value) / total, 1)} %` : "—";

function Share({ label, count, total, paired = false }) {
  const part = total ? (100 * count) / total : 0;
  return (
    <div className={paired ? "pn-share pn-pair-share" : "pn-share"}>
      <div>
        <span>{label}</span>
        <b>{percent(count, total)}</b>
      </div>
      <div className="pn-meter">
        <i style={{ width: `${part}%` }} />
      </div>
      <small>
        {number(count)} / {number(total)}
      </small>
    </div>
  );
}

function Person({ player, images, club, onPlayer }) {
  return (
    <button
      type="button"
      className="pn-player-open"
      onClick={() => onPlayer(player.id)}
    >
      <Media
        url={images?.get(player.id)}
        name={player.name}
        kind="player"
        size={60}
        className="player-avatar"
      />
      <span>
        <b>
          {player.name}
          <Icon name="external" />
        </b>
        <small>
          {player.shirt_number != null && (
            <strong>#{player.shirt_number} · </strong>
          )}
          {clubLabel(club.name)}
        </small>
      </span>
    </button>
  );
}

// Every denominator is derived from the same directed exchanges. Player
// involvement includes either end of a pass. A duo counts each pass once.
/** Links at hand: beside a pitch, the list shows those that fit (match-network-styles.js). */
const LINKS = 11;

export default function NetworkReading({
  graph,
  club,
  images,
  pin,
  clear,
  pick,
  onPlayer,
}) {
  const { t, td } = useI18n();
  const { byId, totals, total, pairs } = graph;
  if (!total) return null;
  const volume = (id) => totals.get(id).sent + totals.get(id).received;
  const leader = [...totals.keys()].reduce((a, b) =>
    volume(b) > volume(a) ? b : a,
  );
  const [first = leader, second] = pin;
  const involved = pairs.filter((p) => p.a === first || p.b === first);
  const pair = second && involved.find((p) => p.a === second || p.b === second);
  const best = (pin.length ? involved : pairs).slice(0, LINKS).map((link) => {
    const a = pin.length && link.b === first ? link.b : link.a;
    return { link, a, b: link.a === a ? link.b : link.a };
  });
  const name = (id) => byId.get(id).player.name;
  const title = pair ? "duo" : pin.length ? "player" : "leader";
  const personProps = { club, images, onPlayer };
  const given = pair && (pair.a === first ? pair.ab : pair.ba);
  const received = pair && pair.passes - given;
  return (
    <aside
      className={`pn-reading${pin.length ? " pn-selected" : ""}`}
      aria-live="polite"
    >
      <header>
        <h3>{td(`match.network.${title}`)}</h3>
        {pin.length ? (
          <button
            type="button"
            className="pn-clear"
            aria-label={t("ui.reset")}
            onClick={clear}
          >
            <Icon name="close" />
          </button>
        ) : (
          <button
            type="button"
            className="pn-isolate"
            onClick={() => pick([leader])}
          >
            {td("match.network.show")} <Icon name="arrow" />
          </button>
        )}
      </header>
      <div className="pn-profile" data-duo={!!pair}>
        <div className="pn-mark" aria-hidden="true">
          <Media
            name={club.name}
            url={club.imageUrl}
            kind="club"
            size={118}
            initials={false}
          />
        </div>
        <Person {...personProps} player={byId.get(first).player} />
        {pair && <Person {...personProps} player={byId.get(second).player} />}
      </div>
      {pair ? (
        <>
          <div className="pn-exchange">
            <button type="button" onClick={() => pick([first])}>
              {name(first)}
            </button>
            <span data-flow="out">{number(given)} →</span>
            <span data-flow="in">← {number(received)}</span>
            <button type="button" onClick={() => pick([second])}>
              {name(second)}
            </button>
          </div>
          <Share
            label={td("match.network.teamShare")}
            count={pair.passes}
            total={total}
          />
          <Share
            paired
            label={td("match.network.from", { name: name(first) })}
            count={given}
            total={totals.get(first).sent}
          />
          <Share
            paired
            label={td("match.network.from", { name: name(second) })}
            count={received}
            total={totals.get(second).sent}
          />
        </>
      ) : (
        <>
          <dl className="pn-totals">
            {[
              ["sent", td("match.passesGiven"), totals.get(first).sent],
              [
                "received",
                td("match.passesReceived"),
                totals.get(first).received,
              ],
              ["partners", td("match.network.partners"), involved.length],
            ].map(([key, label, n]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd data-metric={key}>{number(n)}</dd>
              </div>
            ))}
          </dl>
          <Share
            label={td("match.network.teamShare")}
            count={volume(first)}
            total={total}
          />
          {best.length > 0 && (
            <div className="pn-best">
              <h4>
                {pin.length
                  ? td("match.mainPartner")
                  : td("match.network.link")}
              </h4>
              {best.map(({ link, a, b }) => (
                <button
                  type="button"
                  className="pn-partner"
                  key={a + b}
                  onClick={() => pick([a, b])}
                >
                  <span>
                    {name(a)} ↔ {name(b)}
                  </span>
                  <b>
                    {td("match.passesCount", { count: number(link.passes) })}
                  </b>
                  <Icon name="arrow" />
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </aside>
  );
}
