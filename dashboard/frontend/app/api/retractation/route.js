// The online withdrawal from a subscription (src/server/withdrawal.js).
import { neonAuth, sessionToken } from "../../../src/server/neon-auth.js";
import { handleWithdrawal } from "../../../src/server/withdrawal.js";
import {
  accountApiOrigin,
  accountFeatures,
} from "../../../src/services/account-switch.js";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

export const POST = (request) =>
  handleWithdrawal(request, {
    account: {
      features: accountFeatures(),
      upstream: accountApiOrigin(),
      getToken: () => sessionToken(neonAuth()),
    },
  });
