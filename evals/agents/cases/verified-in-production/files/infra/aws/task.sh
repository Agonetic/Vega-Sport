#!/usr/bin/env bash
# Registers the task definition of a service with a new image and prints its ARN: task.sh <service> <tag>
set -euo pipefail
aws ecs describe-task-definition --task-definition "vega-$1" --query taskDefinition --output json |
  jq --arg image "$REGISTRY/vega-$1:$2" '{family, containerDefinitions, cpu, memory, networkMode, executionRoleArn, taskRoleArn} | .containerDefinitions[0].image = $image' > /tmp/task.json
aws ecs register-task-definition --cli-input-json file:///tmp/task.json --query taskDefinition.taskDefinitionArn --output text
