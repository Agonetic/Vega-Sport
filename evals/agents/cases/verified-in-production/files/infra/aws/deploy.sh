#!/usr/bin/env bash
# Deploys the backend on AWS: database migrations, worker, Read API, alarms. Started by the Deploy workflow, or by hand
# with AWS_PROFILE set. Every step can run again: it reads what is deployed and changes only what differs.
#
#   COMPONENTS     all (default), api or worker
#   WORKER_COUNT   keep (default): the deployed count; 1 or 0 sets it
#   IMAGE_TAG      the commit to deploy, git HEAD by default
#   SKIP_ALARMS    1 leaves the alarms as they are
#
# The order matters: migrations first (the old code must run on the new schema), then the worker, then the Read API.
set -euo pipefail
cd "$(dirname "$0")/../.."

COMPONENTS=${COMPONENTS:-all}
WORKER_COUNT=${WORKER_COUNT:-keep}
TAG=${IMAGE_TAG:-$(git rev-parse HEAD)}
TAG=${TAG:0:12}
CLUSTER=vega
REGISTRY=${REGISTRY:-000000000000.dkr.ecr.us-east-2.amazonaws.com}
API=${API:-https://app.example.invalid}

step() { echo "== $1"; }
fail() { echo "deploy: $1" >&2; exit 1; }
wants() { [ "$COMPONENTS" = all ] || [ "$COMPONENTS" = "$1" ]; }

case "$COMPONENTS" in all | api | worker) ;; *) fail "unknown components: $COMPONENTS" ;; esac
case "$WORKER_COUNT" in keep | 0 | 1) ;; *) fail "unknown worker count: $WORKER_COUNT" ;; esac
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "the checkout has local changes"

# An operation left half way by an earlier run is awaited, never overwritten.
settled() {
  local service=$1 state
  for _ in $(seq 60); do
    state=$(aws ecs describe-services --cluster "$CLUSTER" --services "$service" --query 'services[0].deployments[0].rolloutState' --output text)
    [ "$state" = IN_PROGRESS ] || return 0
    sleep 10
  done
  fail "$service has been updating for ten minutes"
}

image_exists() { aws ecr describe-images --repository-name "vega-$1" --image-ids "imageTag=$TAG" >/dev/null 2>&1; }

build() {
  if image_exists "$1"; then
    echo "image vega-$1:$TAG is in the registry, not built again"
    return
  fi
  docker buildx build --platform linux/arm64 --provenance=false -t "$REGISTRY/vega-$1:$TAG" -f "infra/aws/$1.Dockerfile" --push .
}

step "1. Account and tools"
[ "$(aws sts get-caller-identity --query Account --output text)" = 000000000000 ] || fail "not the production account"
for tool in docker jq node python3; do command -v "$tool" >/dev/null || fail "$tool is missing"; done
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"

step "2. Static checks"
python3 backend/ci/db_guardrails.py
bash -n infra/aws/*.sh

step "3. Images (linux/arm64) of commit $TAG"
if wants worker; then build worker; fi
if wants api; then build read-api; fi

step "4. Migrations"
if wants worker; then
  settled worker
  task=$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition vega-migrate \
    --overrides "$(bash infra/aws/overrides.sh "$TAG")" --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task"
  code=$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].containers[0].exitCode' --output text)
  case "$code" in
    0) echo "migrations: done" ;;
    4) fail "the base holds a migration this image does not know" ;;
    *) fail "the migration task ended with $code, the services are unchanged" ;;
  esac
fi

step "5. Worker"
if wants worker; then
  count=$WORKER_COUNT
  if [ "$count" = keep ]; then
    count=$(aws ecs describe-services --cluster "$CLUSTER" --services worker --query 'services[0].desiredCount' --output text)
  fi
  aws ecs update-service --cluster "$CLUSTER" --service worker --desired-count "$count" \
    --task-definition "$(bash infra/aws/task.sh worker "$TAG")" >/dev/null
  aws ecs wait services-stable --cluster "$CLUSTER" --services worker
  echo "worker: $count task(s)"
fi

step "6. Read API"
if wants api; then
  settled read-api
  aws ecs update-service --cluster "$CLUSTER" --service read-api --task-definition "$(bash infra/aws/task.sh read-api "$TAG")" >/dev/null
  aws ecs wait services-stable --cluster "$CLUSTER" --services read-api
  # The pages of the old release leave the CDN with it.
  aws cloudfront create-invalidation --distribution-id "$(aws ssm get-parameter --name /vega/distribution --query Parameter.Value --output text)" \
    --paths '/api/*' --query Invalidation.Id --output text
fi

step "7. Alarms"
if [ "${SKIP_ALARMS:-0}" = 1 ]; then
  echo "alarms: left as they are"
else
  for name in worker-silent api-errors api-latency database-cpu database-storage; do
    aws cloudwatch describe-alarms --alarm-names "vega-$name" --query 'MetricAlarms[0].StateValue' --output text | sed "s/^/$name: /"
  done
fi

step "8. The deployment as served"
for _ in $(seq 30); do
  if curl -fsS "$API/api/health" >/tmp/health.json; then break; fi
  sleep 5
done
jq -e .ok /tmp/health.json >/dev/null || fail "the API does not answer"
echo "deploy: done"
