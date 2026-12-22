import { readFileSync } from "node:fs";
import { ImageResponse } from "next/og";
import { BRAND_SHARE_IMAGE } from "../../../src/brand-config.js";

// Keep the original API usable by previously installed clients, including
// the optional light tile. New manifests reference the kit PNGs directly.
const icons = new Map([
  [
    180,
    readFileSync(
      new URL("../../../public/apple-touch-icon.png", import.meta.url),
    ),
  ],
  [
    192,
    readFileSync(
      new URL(
        "../../../public/branding/agonetic/icon-192.png",
        import.meta.url,
      ),
    ),
  ],
  [
    512,
    readFileSync(
      new URL(
        "../../../public/branding/agonetic/icon-512.png",
        import.meta.url,
      ),
    ),
  ],
]);
const mark = readFileSync(
  new URL(
    "../../../public/branding/agonetic/symbol-light.svg",
    import.meta.url,
  ),
);

export function GET(request) {
  const params = new URL(request.url).searchParams;
  if (params.get("kind") !== "icon")
    return new Response(null, {
      status: 308,
      headers: { Location: BRAND_SHARE_IMAGE },
    });

  const requested = Number(params.get("size"));
  const side = icons.has(requested) ? requested : 512;
  if (params.get("theme") !== "light")
    return new Response(icons.get(side), {
      headers: { "Content-Type": "image/png" },
    });

  const width = Math.round(side * 0.66);
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: "#F2F1ED",
      }}
    >
      <img
        alt=""
        src={"data:image/svg+xml;base64," + mark.toString("base64")}
        width={width}
        height={width}
      />
    </div>,
    { width: side, height: side },
  );
}
