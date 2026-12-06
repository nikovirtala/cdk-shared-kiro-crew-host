#!/bin/bash
# Runs the bootstrap script's install steps for real, as root in an Amazon Linux 2023 container: dnf,
# extraPackages, Kiro Crew's channel installer, kiro-cli with the right and a wrong checksum, mise, and
# a gateway started as `crew` with no key, whose tunnel status the script's own reader must answer.
# CI (.github/workflows/real-installers.yml) runs it; each step can be run on its own:
#
#   KIRO_CREW_VERSION=0.14.2 test/real-installers.sh install gateway
#
# Steps: packages, user, imds, mkfs, crew, kiro-cli, mise, gateway, refused. With none, all run in order.
# shellcheck disable=SC2016  # the single-quoted commands expand in the crew user's shell
# AWS is never called: the script's status and signal functions are replaced by writers to the log.
set -Eeuo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=${KCH_SCRIPT:-$HERE/../src/assets/bootstrap.sh}
ARTIFACTS=${ARTIFACTS:-$HERE/../ci-artifacts}
for v in "${KIRO_CREW_VERSION:-0.14.2}" "${KIRO_CLI_VERSION:-3.8.2}"; do
  [[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not an X.Y.Z version: $v"; exit 2; }
done
mkdir -p "$ARTIFACTS"
LOG=$ARTIFACTS/real-installers.log
exec > >(tee -a "$LOG") 2>&1

export KIRO_CREW_VERSION=${KIRO_CREW_VERSION:-0.14.2}
export KIRO_CLI_VERSION=${KIRO_CLI_VERSION:-3.8.2}
export KIRO_REGION=${KIRO_REGION:-eu-central-1}
export EXTRA_PACKAGES=${EXTRA_PACKAGES:-"git nope-no-such-package-xyz"}
export AWS_REGION=eu-north-1 BOOTSTRAP_STATUS_PARAMETER=/ci/status ASG_LOGICAL_ID=Ci STACK_NAME=ci
export KCH_NAP=1
# shellcheck disable=SC1090
. "$SCRIPT"

# The script's AWS writers become log lines: this job proves the installers, not AWS.
put_status() { echo "STATUS PARAMETER <<<"; echo "$1"; echo ">>>"; }
signal() { echo "SIGNAL --success $1 --reason $2"; }
heading() { printf '\n==== %s ====\n' "$*"; }
expect_failure() { # expect_failure <what> <command...>: the command must exit 1, having written its reason
  local what=$1 out rc=0; shift
  out=$("$@" 2>&1) || rc=$?
  echo "$out"
  [ "$rc" = 1 ] || { echo "EXPECTED a refusal for $what, got status $rc"; exit 1; }
  echo "REFUSED as expected: $what"
}

step_packages() {
  heading "packages: dnf, the base packages, extraPackages ($EXTRA_PACKAGES)"
  install_packages
  rpm -q aws-cfn-bootstrap amazon-cloudwatch-agent
  local p
  for p in $EXTRA_PACKAGES; do
    case "$p" in nope-*) if rpm -q "$p" >/dev/null 2>&1; then echo "$p was installed?"; exit 1; fi ;; *) rpm -q "$p" ;; esac
  done
  ls -l /opt/aws/bin/cfn-signal
}

step_user() {
  heading "user: crew has no sudo and no admin group"
  create_user
  id crew
  if id -nG crew | grep -qwE 'wheel|adm|sudo|root'; then echo "crew is in an admin group"; exit 1; fi
  if grep -rqsE '^[^#]*\bcrew\b' /etc/sudoers /etc/sudoers.d; then echo "crew has a sudoers entry"; exit 1; fi
  stat -c '%U:%G %a %n' /home/crew /home/crew/.kiro /home/crew/.kiro/crew /var/lib/crew
}

step_imds() {
  heading "imds: the crew user is refused the metadata service (needs NET_ADMIN)"
  if block_imds; then
    iptables -w -S OUTPUT | grep -- '--uid-owner' || iptables -w -S OUTPUT
    echo "the rule is in place"
  else
    echo "WARNING: the rule could not be applied in this container (no NET_ADMIN?)"
    [ "${REQUIRE_IMDS:-}" != 1 ] || exit 1
  fi
}

step_crew() {
  heading "crew: Kiro Crew $KIRO_CREW_VERSION with the channel installer"
  curl -fsSL https://download.crew.kiro.dev/cli.sh -o /tmp/cli.sh
  local sha; sha=$(sha256sum /tmp/cli.sh | cut -d' ' -f1)
  echo "cli.sh sha256: $sha"
  expect_failure "an installer whose SHA-256 differs (CH-12)" env INSTALLER_SHA256="$(printf '0%.0s' {1..64})" bash -c ". '$SCRIPT'; put_status() { echo \"\$1\"; }; signal() { :; }; install_kiro_crew"
  install_kiro_crew
  as_crew kirocrew --version
}

step_kiro_cli() {
  local arch
  arch=$(uname -m)
  heading "kiro-cli $KIRO_CLI_VERSION (musl, $arch): a wrong checksum, then the right one"
  echo "glibc: $(ldd --version 2>&1 | sed -n 1p)"
  KIRO_CLI_SHA256=$(curl -fsSL "$KIRO_CLI_BASE_URL/$KIRO_CLI_VERSION/kirocli-$arch-linux-musl.zip.sha256" | tr -d '[:space:]')
  echo "published sha256: $KIRO_CLI_SHA256"
  expect_failure "a kiro-cli zip whose SHA-256 differs (CH-35)" env KIRO_CLI_SHA256="$(printf 'f%.0s' {1..64})" bash -c ". '$SCRIPT'; put_status() { echo \"\$1\"; }; signal() { :; }; install_kiro_cli"
  export KIRO_CLI_SHA256
  install_kiro_cli
  as_crew sh -c '"$HOME/.local/bin/kiro-cli" --version'
}

step_mise() {
  heading "mise $MISE_VERSION: a wrong checksum, then the published one"
  expect_failure "a mise binary whose SHA-256 differs (CH-38)" bash -c ". '$SCRIPT'; MISE_SHA256_X64=$(printf '0%.0s' {1..64}); MISE_SHA256_ARM64=\$MISE_SHA256_X64; put_status() { echo \"\$1\"; }; signal() { :; }; install_mise"
  install_mise
  as_crew sh -c '"$HOME/.local/bin/mise" --version'
}

start_gateway() { # start_gateway: the gateway as crew, in the background, until it answers
  heading "gateway: kirocrew gateway as crew on 127.0.0.1:$PORT"
  : > "$ARTIFACTS/gateway.log"; chmod 666 "$ARTIFACTS/gateway.log"
  nohup "${CREW_CMD[@]}" kirocrew gateway >> "$ARTIFACTS/gateway.log" 2>&1 &
  local i
  for i in $(seq 1 90); do
    curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:$PORT/" 2>/dev/null && { echo "the gateway answers after ~$((i * 2))s"; return 0; }
    sleep 2
  done
  echo "the gateway never answered"; tail -n 40 "$ARTIFACTS/gateway.log"; return 1
}

stop_gateway() {
  as_crew kirocrew stop >/dev/null 2>&1 || true
  pkill -u crew -f 'kirocrew gateway' 2>/dev/null || true
  sleep 3
}

step_gateway() {
  heading "gateway with no key: the status reader must answer 'waiting'"
  as_crew mkdir -p /home/crew/.kiro/crew
  configure_crew
  start_gateway
  local answer kind
  answer=$(tunnel_status)
  echo "tunnel_status: $answer"
  kind=${answer%%$'\t'*}
  [ "$kind" = waiting ] || { echo "EXPECTED waiting, got $kind"; tail -n 40 "$ARTIFACTS/gateway.log"; exit 1; }
  echo "raw /api/tunnel/status:"
  curl -fsS "http://127.0.0.1:$PORT/api/tunnel/status?token=$(as_crew kirocrew token | sed -n 's/.*[?&]token=\([^&[:space:]]*\).*/\1/p' | head -n1)"
  echo
  stop_gateway
}

step_mkfs() {
  heading "mkfs: the real mkfs.xfs formats a blank volume with the script's label, and never a formatted one (CH-27)"
  local img=/tmp/kch-data.img
  rm -f "$img"; truncate -s 512M "$img"
  format_if_blank "$img"
  [ "$(blkid -o value -s LABEL "$img")" = "$FS_LABEL" ] || { echo "the label is not $FS_LABEL"; blkid "$img"; exit 1; }
  blkid "$img"
  local before; before=$(blkid -o value -s UUID "$img")
  format_if_blank "$img"
  [ "$(blkid -o value -s UUID "$img")" = "$before" ] || { echo "a formatted volume was formatted again"; exit 1; }
  echo "kept the filesystem $before"
  rm -f "$img"
}

step_refused() {
  heading "gateway with a key the relay does not know: the status reader must answer 'refused'"
  install -d -o crew -g crew -m 0700 /var/lib/crew
  (umask 077; echo "ksk_ci_invalid_key_0123456789abcdef" > "$LEASE_KEY"); chown crew:crew "$LEASE_KEY"; chmod 0400 "$LEASE_KEY"
  configure_crew
  start_gateway
  local answer kind i
  for i in $(seq 1 30); do
    answer=$(tunnel_status); kind=${answer%%$'\t'*}
    echo "tunnel_status: $answer"
    [ "$kind" = refused ] && break
    sleep 4
  done
  [ "$kind" = refused ] || { echo "EXPECTED refused, got $kind"; tail -n 40 "$ARTIFACTS/gateway.log"; exit 1; }
  stop_gateway
}

steps=("$@")
[ ${#steps[@]} -gt 0 ] || steps=(packages user imds mkfs crew kiro-cli mise gateway refused)
[ "${steps[0]}" != install ] || steps=(packages user imds crew kiro-cli mise)
for s in "${steps[@]}"; do
  case "$s" in
    packages) step_packages ;;
    user) step_user ;;
    imds) step_imds ;;
    mkfs) step_mkfs ;;
    crew) step_crew ;;
    kiro-cli) step_kiro_cli ;;
    mise) step_mise ;;
    gateway) step_gateway ;;
    refused) step_refused ;;
    *) echo "unknown step $s"; exit 2 ;;
  esac
done
heading "versions"
as_crew kirocrew --version
as_crew sh -c '"$HOME/.local/bin/kiro-cli" --version; "$HOME/.local/bin/mise" --version' || true
echo "ALL REQUESTED STEPS PASSED"
