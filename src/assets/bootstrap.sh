#!/bin/bash
# Placeholder bootstrap. Task 1.2 replaces this file with the real one; the construct writes its
# settings to /etc/kiro-crew-host/env and runs this script, and does nothing else on the instance.
#
# It signals FAILURE on purpose, so a release that carries only this placeholder never looks like
# a working crew.
set -uo pipefail

set -a
# shellcheck disable=SC1091
. /etc/kiro-crew-host/env
set +a

command -v cfn-signal >/dev/null 2>&1 || dnf install -y aws-cfn-bootstrap

aws ssm put-parameter \
  --region "$AWS_REGION" \
  --name "$BOOTSTRAP_STATUS_PARAMETER" \
  --type String \
  --overwrite \
  --value "placeholder: task 1.2 replaces this"

cfn-signal --success false \
  --reason "placeholder: task 1.2 replaces this" \
  --stack "$STACK_NAME" \
  --resource "$ASG_LOGICAL_ID" \
  --region "$AWS_REGION"
