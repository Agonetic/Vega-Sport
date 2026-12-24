#!/usr/bin/env bash
# Install before assuming a role. Keep Docker and Buildx in the same private runner directory.
set -euo pipefail

if ! command -v docker-credential-ecr-login >/dev/null; then
  sudo apt-get -qq update
  sudo apt-get -y --no-install-recommends install amazon-ecr-credential-helper
fi
command -v docker-credential-ecr-login >/dev/null

# Only this registry uses the helper. Docker Hub and the build cache keep their own authentication.
account=$(cut -d : -f 5 <<< "$CFN_ROLE")
[[ $account =~ ^[0-9]{12}$ && $AWS_REGION =~ ^[a-z0-9-]+$ ]] || exit 1
registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com"
config=$(mktemp -d "$RUNNER_TEMP/worker-docker.XXXXXX")
printf '{"credHelpers":{"%s":"ecr-login"}}\n' "$registry" > "$config/config.json"
{
  echo "DOCKER_CONFIG=$config"
  echo "VEGA_ECR_REGISTRY=$registry"
  echo "AWS_ECR_DISABLE_CACHE=true"
} >> "$GITHUB_ENV"
