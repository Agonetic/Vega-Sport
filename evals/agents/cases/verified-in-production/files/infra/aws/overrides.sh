#!/usr/bin/env bash
# The migration task runs the worker's new image: overrides.sh <tag>
printf '{"containerOverrides":[{"name":"migrate","environment":[{"name":"TAG","value":"%s"}]}]}' "$1"
