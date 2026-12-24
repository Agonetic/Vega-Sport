// The analyses a plan opens, worked out by the site (src/server/reserved-analyses.js).
import { neonAuth, sessionToken } from "../../../../src/server/neon-auth.js";
import { handleReservedAnalysis } from "../../../../src/server/reserved-analyses.js";
import {
  accountApiOrigin,
  accountFeatures,
  paywallSetting,
} from "../../../../src/services/account-switch.js";

export const dynamic = "force-dynamic";

const handle = async (request, { params }) =>
  handleReservedAnalysis(request, (await params).kind, {
    mode: paywallSetting(),
    account: {
      features: accountFeatures(),
      upstream: accountApiOrigin(),
      getToken: () => sessionToken(neonAuth()),
    },
  });

export const POST = handle;
export const GET = handle;
