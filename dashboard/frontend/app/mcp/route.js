// The MCP server, on the address a client types (src/server/mcp-proxy.js). Off, the address does not exist.
import { handleMcpRequest } from "../../src/server/mcp-proxy.js";
import {
  accountFeatures,
  mcpOrigin,
} from "../../src/services/account-switch.js";

export const dynamic = "force-dynamic";
export const maxDuration = 40;

const handle = (request) =>
  handleMcpRequest(request, {
    features: accountFeatures(),
    upstream: mcpOrigin(),
  });

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
export const PATCH = handle;
export const HEAD = handle;
export const OPTIONS = handle;
