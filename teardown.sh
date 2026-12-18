#!/usr/bin/env bash
# Removes everything the quiz created: empties the site bucket, deletes the stack and the artifacts bucket.
set -euo pipefail
cd "$(dirname "$0")"
export AWS_PROFILE="${AWS_PROFILE:-default}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_PAGER=""
STACK="${STACK:-live-quiz}"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
ARTIFACTS="${STACK}-artifacts-${ACCOUNT}-${AWS_REGION}"

BUCKET=$(aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='SiteBucketName'].OutputValue" --output text 2>/dev/null || true)
if [ -n "$BUCKET" ] && [ "$BUCKET" != "None" ]; then
  aws s3 rm "s3://${BUCKET}" --recursive >/dev/null
fi
aws cloudformation delete-stack --stack-name "$STACK"
echo "Waiting for the stack to delete (CloudFront takes a while)..."
aws cloudformation wait stack-delete-complete --stack-name "$STACK"
if aws s3api head-bucket --bucket "$ARTIFACTS" >/dev/null 2>&1; then
  aws s3 rb "s3://${ARTIFACTS}" --force >/dev/null
fi
echo "Removed."
