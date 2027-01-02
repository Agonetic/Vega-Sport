/**
 * The image of a shared link of « S'il signe là » (1200 × 630), by the hand of the alerts' picture (docs/DESIGN.md): the
 * player in the dots of our symbol, his chance in the colour of the club he would join, and one dot for each chance in
 * a hundred. Everything else is ink or grey, on paper.
 */
import React from "react";
import { SITE_HOST } from "../brand-config.js";
import { CARD_COLORS, WORDMARK } from "../brand-mark.js";

export const WIDTH = 1200;
export const HEIGHT = 630;

/** LINE: the dots that are not chances. */
const { BG, INK, LINE, MUTED } = CARD_COLORS;
const LEFT = 64;
const COLUMN = 560;
const DOT = { across: 25, size: 16, step: 22 };

const row = (style) => ({ display: "flex", alignItems: "center", ...style });
/** Long names keep their two lines: the letters get smaller, never cut. `beside`: what stands before the name. */
const nameSize = (text, beside = 0) =>
  Math.min(60, Math.floor((COLUMN - beside) / (0.6 * (text.length || 1))));
const ARROW = 52;
const CREST = 56;

/** Drawn: our font files have no arrow, and a letter they lack is asked of another site (card-fonts.js). */
const Arrow = () => (
  <svg width={ARROW} height="40" viewBox="0 0 52 40" fill="none">
    <path
      d="M2 20h42M29 5l15 15-15 15"
      stroke={INK}
      strokeWidth="6"
      strokeLinejoin="miter"
    />
  </svg>
);

function Dots({ chance, colour }) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        width: DOT.across * DOT.step,
        marginTop: 26,
      }}
    >
      {Array.from({ length: 100 }, (_, i) => (
        <div
          key={i}
          style={{
            width: DOT.size,
            height: DOT.size,
            margin: (DOT.step - DOT.size) / 2,
            borderRadius: DOT.size,
            background: i < chance ? colour : LINE,
          }}
        />
      ))}
    </div>
  );
}

/** `face`: the dotted portrait, and `crest`: data URLs or null; `colour`: the club's, or null for ink. */
export function transferCard({ found, face, crest, colour, texts }) {
  const { player, club, chance, price, winter } = found;
  const strong = colour || INK;
  const size = Math.min(
    nameSize(player.name),
    nameSize(club.name, ARROW + CREST + 32),
  );
  return (
    <div
      style={{
        display: "flex",
        position: "relative",
        width: WIDTH,
        height: HEIGHT,
        background: BG,
        color: INK,
        fontFamily: "Inter",
      }}
    >
      {face && (
        <img
          alt=""
          src={face}
          width={600}
          height={432}
          style={{ position: "absolute", right: -40, top: 104 }}
        />
      )}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: COLUMN + LEFT,
          padding: `44px 0 0 ${LEFT}px`,
        }}
      >
        <img
          alt="Agonetic"
          src={WORDMARK.src}
          width={Math.round((36 * WORDMARK.width) / WORDMARK.height)}
          height={36}
        />
        <div
          style={{
            display: "flex",
            marginTop: 32,
            fontSize: size,
            fontWeight: 700,
            lineHeight: 1.1,
            letterSpacing: "-0.035em",
          }}
        >
          {player.name}
        </div>
        <div
          style={row({
            gap: 16,
            marginTop: 8,
            fontSize: size,
            fontWeight: 700,
            lineHeight: 1.1,
            letterSpacing: "-0.035em",
          })}
        >
          <Arrow />
          {crest && (
            <img
              alt=""
              src={crest}
              width={CREST}
              height={CREST}
              style={{ objectFit: "contain" }}
            />
          )}
          <div style={{ display: "flex" }}>{club.name}</div>
        </div>
        <div style={row({ marginTop: 22, gap: 24 })}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              fontSize: 158,
              fontWeight: 700,
              lineHeight: 1,
              letterSpacing: "-0.06em",
              color: strong,
            }}
          >
            {chance}
            <div
              style={{
                display: "flex",
                marginBottom: 10,
                fontSize: 84,
                letterSpacing: 0,
              }}
            >
              %
            </div>
          </div>
          <div
            style={{
              display: "flex",
              width: 262,
              fontSize: 26,
              lineHeight: 1.25,
            }}
          >
            {texts[`transfer.until.${winter ? "winter" : "summer"}`]}
          </div>
        </div>
        <Dots chance={chance} colour={strong} />
      </div>
      <div
        style={{
          ...row({ justifyContent: "space-between" }),
          position: "absolute",
          left: LEFT,
          right: LEFT,
          bottom: 34,
          fontSize: 20,
          color: MUTED,
        }}
      >
        <div style={{ display: "flex" }}>{SITE_HOST}</div>
        <div style={{ display: "flex" }}>
          {price
            ? `${texts["transfer.price"]} ${price} M€`
            : texts["transfer.free"]}
        </div>
      </div>
    </div>
  );
}
