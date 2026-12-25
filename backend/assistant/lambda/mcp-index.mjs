// Lambda entry of the MCP server (infra/aws/account-ai.yaml, function vega-v2-account-mcp): outside the VPC, behind its
// Function URL (BUFFERED). Its settings come from the stack's environment; without them every request answers
// 503 NOT_CONFIGURED (src/mcp/server.mjs). The AWS SDK that invokes the store is the Node.js runtime's own.
import { lambdaHandler } from "../src/mcp/lambda.mjs";
import { createMcpFromEnv } from "../src/mcp/server.mjs";

export const handler = lambdaHandler(createMcpFromEnv(process.env, { log: console.log }));
