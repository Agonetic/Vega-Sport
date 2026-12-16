// Server-only card artwork. Use the same outlined SVG as the dark footer.
// A data URL lets Satori render it without fetching a public URL at runtime.
import { readFileSync } from "node:fs";

const logo = readFileSync(new URL("../public/branding/agonetic/logo-dark.svg", import.meta.url));
export const WORDMARK = {
  src: "data:image/svg+xml;base64," + logo.toString("base64"),
  width: 1075,
  height: 234,
};
