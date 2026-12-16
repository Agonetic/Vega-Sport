// Better Auth returns a one-time token in the query. Never render a page at
// that URL or forward it in the document request or as a referrer.
import { accountFeatures } from "../../../src/services/account-switch.js";

export function GET(request) {
  if (!accountFeatures().auth) return new Response(null, { status: 404 });
  const params = new URL(request.url).searchParams;
  const token = params.has("error") ? null : params.get("token");
  const fragment = token ? "#" + encodeURIComponent(token) : "";
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/connexion?mode=reinitialisation" + fragment,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
