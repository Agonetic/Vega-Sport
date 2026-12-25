// Lambda entry of the assistant (infra/aws/account-ai.yaml, function vega-v2-account-assistant): outside the VPC,
// behind its Function URL in RESPONSE_STREAM mode, so the answer is read as it is written. `awslambda` is the
// Node.js runtime's own. Its settings come from the stack's environment; without them every request answers
// 503 NOT_CONFIGURED (src/agent/handler.mjs).
import { createAssistantFromEnv } from "../src/agent/handler.mjs";
import { lambdaHandler } from "../src/agent/http.mjs";

const { streamifyResponse, HttpResponseStream } = globalThis.awslambda;

export const handler = streamifyResponse(lambdaHandler(createAssistantFromEnv(process.env, { log: console.log }), HttpResponseStream.from.bind(HttpResponseStream)));
