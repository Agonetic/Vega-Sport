// Server-only card artwork. Use the same outlined SVG as the light footer.
// A data URL lets Satori render it without fetching a public URL at runtime.
import { readFileSync } from "node:fs";

const logo = readFileSync(
  new URL("../public/branding/agonetic/logo-light.svg", import.meta.url),
);
export const WORDMARK = {
  src: "data:image/svg+xml;base64," + logo.toString("base64"),
  width: 1075,
  height: 234,
};

// Published images always use Paper, independently of the visitor's theme.
// Semantic data colours stay distinct from Agonetic's violet.
export const CARD_COLORS = {
  BG: "#F2F1ED",
  PANEL: "#FFFFFF",
  LINE: "#D6D5D0",
  INK: "#121517",
  MUTED: "#56595B",
  SOFT: "#31343B",
  ACCENT: "#5146AB",
  WARM: "#974310",
  WIN: "#116A45",
  DRAW: "#56595B",
  LOSS: "#A7303C",
};
