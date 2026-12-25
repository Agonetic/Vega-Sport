/**
 * What the browser gets when @neon/auth imports `zod` (next.config.mjs, turbopack.resolveAlias): the one check it makes
 * there, of an anonymous token's two fields, which this site never asks for. zod itself is 20 KB of every signed-in
 * visitor's download. The server keeps zod. tests/auth-client-weight.test.mjs fails if a new version of @neon/auth
 * asks for more than this.
 */
const string = (value) => typeof value === "string";
const number = (value) => Number.isFinite(value);

const object = (shape) => ({
  safeParse(value) {
    const fields = Object.entries(shape);
    const valid =
      typeof value === "object" &&
      value !== null &&
      fields.every(([key, check]) => check(value[key]));
    return valid
      ? {
          success: true,
          data: Object.fromEntries(fields.map(([key]) => [key, value[key]])),
        }
      : { success: false };
  },
});

export default { object, string: () => string, number: () => number };
