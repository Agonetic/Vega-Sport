import { BRAND_NAME, BRAND_SHORT_NAME } from "../src/brand-config.js";

export default function manifest() {
  return {
    name: BRAND_NAME,
    short_name: BRAND_SHORT_NAME,
    start_url: "/",
    display: "standalone",
    background_color: "#0E0F12",
    theme_color: "#0E0F12",
    icons: [
      {
        src: "/branding/agonetic/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/branding/agonetic/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/branding/agonetic/maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
