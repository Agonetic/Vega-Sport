# AWS

One account, region `us-east-2`. The `Deploy` workflow publishes everything, started by hand on `main`.

## Secrets

SSM parameters under `/vega/v2/`, type SecureString. Only the owner puts them there; code and documents only carry their names (`aws ssm describe-parameters`). The services read them when they start.

## Deleting an account

Off since the accounts opened. To switch it on:

1. the parameter `/vega/v2/neon-api-key`: a key of the Neon console limited to the project, created by the owner. The Account API needs it to erase the sign-in itself;
2. `AccountDeletion: "true"` in `infra/aws/account.yaml`;
3. the button on the account page: `shown` in `AccountDelete.jsx`;
4. a Deploy.
