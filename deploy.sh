#!/usr/bin/env bash
# Deploys the live quiz: CloudFormation stack (API, table, site bucket, CloudFront) + the static site.
# Usage: ./deploy.sh            (uses AWS profile "default", region us-east-1, up to 30 players)
#        AWS_PROFILE=x AWS_REGION=y MAX_PLAYERS=50 ./deploy.sh
set -euo pipefail
cd "$(dirname "$0")"

export AWS_PROFILE="${AWS_PROFILE:-default}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_PAGER=""
STACK="${STACK:-live-quiz}"

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
ARTIFACTS="${STACK}-artifacts-${ACCOUNT}-${AWS_REGION}"
echo "Account ${ACCOUNT}, region ${AWS_REGION}, stack ${STACK}"

if ! aws s3api head-bucket --bucket "$ARTIFACTS" >/dev/null 2>&1; then
  echo "Creating artifacts bucket ${ARTIFACTS}"
  if [ "$AWS_REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$ARTIFACTS" >/dev/null
  else
    aws s3api create-bucket --bucket "$ARTIFACTS" --create-bucket-configuration "LocationConstraint=${AWS_REGION}" >/dev/null
  fi
  aws s3api put-public-access-block --bucket "$ARTIFACTS" \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
fi

mkdir -p build
aws cloudformation package --template-file infra/template.yaml --s3-bucket "$ARTIFACTS" \
  --output-template-file build/packaged.yaml >/dev/null
echo "Deploying stack (the first deploy takes 5-10 minutes while CloudFront is created)..."
aws cloudformation deploy --template-file build/packaged.yaml --stack-name "$STACK" \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  ${MAX_PLAYERS:+--parameter-overrides "MaxPlayers=${MAX_PLAYERS}"}

out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
SITE_URL=$(out SiteUrl)
API_URL=$(out ApiUrl)
BUCKET=$(out SiteBucketName)

rm -rf build/site && mkdir -p build/site && cp web/* build/site/
printf 'window.QUIZ_API = "%s";\n' "$API_URL" > build/site/config.js

up() { aws s3 cp build/site/ "s3://${BUCKET}/" --recursive --exclude "*" --include "$1" --content-type "$2" --cache-control "no-cache" >/dev/null; }
up "*.html" "text/html; charset=utf-8"
up "*.css"  "text/css; charset=utf-8"
up "*.js"   "application/javascript; charset=utf-8"
up "*.svg"  "image/svg+xml"
up "*.jpg"  "image/jpeg"
up "*.png"  "image/png"

echo
echo "Presenter: ${SITE_URL}/host.html"
echo "Players:   ${SITE_URL}/  (or scan the QR code on the presenter screen)"
echo "API:       ${API_URL}"
