// The assistant, relayed from the site's own origin (src/server/assistant-proxy.js). Off, the address does not exist.
import { handleAssistantRequest } from "../../../src/server/assistant-proxy.js";
import { neonAuth, sessionToken } from "../../../src/server/neon-auth.js";
import {
  accountFeatures,
  assistantApiOrigin,
} from "../../../src/services/account-switch.js";

export const dynamic = "force-dynamic";
/** The longest answer: the assistant's own limit is shorter (infra/aws/account-ai.yaml). */
export const maxDuration = 180;

const handle = (request) =>
  handleAssistantRequest(request, {
    features: accountFeatures(),
    upstream: assistantApiOrigin(),
    getToken: () => sessionToken(neonAuth()),
  });

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
export const PATCH = handle;
export const HEAD = handle;
