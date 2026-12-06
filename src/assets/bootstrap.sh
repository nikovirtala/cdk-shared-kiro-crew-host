#!/bin/bash
# kiro-crew-host: brings a shared Kiro Crew up on this instance. The construct's user data writes
# /etc/kiro-crew-host/env and this file to /usr/local/sbin/kiro-crew-host, then runs `bootstrap`.
#
#   bootstrap          install the one-shot unit that runs `run`, and start it (resumes after a reboot)
#   run                every step, in order; finished steps are marked in /var/lib/kiro-crew-host/done
#   write-keys         read the secret and write the lease key file and the data home's .env
#   publish-connected  put the Connected metric (the one-minute timer runs this)
#   block-imds         refuse the crew user the instance metadata service
#   tunnel-status      print "<connected|refused|waiting|unreadable><TAB><detail>"
#
# Every function can be called on its own after `source`. Paths, ports and unit names are constants;
# KCH_* variables override them for tests only.

ROOT=${KCH_ROOT:-}
ENV_FILE=/etc/kiro-crew-host/env
SELF=/usr/local/sbin/kiro-crew-host
STATE=/var/lib/kiro-crew-host
DATA_MOUNT=/var/lib/kiro-crew-host/data
VERSION_FILE=$DATA_MOUNT/kiro-crew-version
CREW_USER=crew
CREW_HOME=/home/crew
DATA_HOME=/home/crew/.kiro/crew
LEASE_KEY=/var/lib/crew/lease-key
LOG_FILE=/var/log/crew-bootstrap.log
GATEWAY_LOG=/var/log/kirocrew-gateway.log
PORT=5476
MARGIN=120
DEVICE_NAME=/dev/sdf
# The data volume's XFS label: at most 12 characters, which mkfs.xfs enforces (real-installers proves it).
FS_LABEL=kiro-crew
METRIC_NAMESPACE=KiroCrewHost
INSTALLER_URL=https://download.crew.kiro.dev/cli.sh
KIRO_CLI_BASE_URL=https://prod.download.cli.kiro.dev/stable
# mise, verified against the SHA-256 of that release's published SHASUMS256.txt. Bump the version and
# both digests together.
MISE_VERSION=2026.12.4
MISE_SHA256_X64=afd33f0ecd6682a1760541af388d3b3edb005b7b225193af87221cba0bc45128
MISE_SHA256_ARM64=ddf0f92897d024ee839a6c06358df6a7a2563cf04f33f7fd4d27618dfa525a46
BASE_PACKAGES="aws-cfn-bootstrap amazon-cloudwatch-agent openssl tar gzip unzip util-linux shadow-utils libstdc++ iptables-nft xfsprogs logrotate python3 which findutils"
EXPLAIN="create a key on the crew's Other hosts tab in AWS Console → Kiro → Shared Crew and put it in the secret"
CREW_PATH=${KCH_CREW_PATH:-$CREW_HOME/.local/bin:$CREW_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin}
export LC_ALL=C.UTF-8

rp() { printf '%s%s' "$ROOT" "$1"; }
# mkdir_own <mode> <dir>...: directories owned by the crew user.
mkdir_own() { local m=$1; shift; mkdir -p "$@"; chown "$CREW_USER:$CREW_USER" "$@"; chmod "$m" "$@"; }
nap() { sleep "${KCH_NAP:-$1}"; }
ascii() { LC_ALL=C tr -cd '\n\40-\176'; }
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
warn() { log "WARNING: $*"; }

load_env() {
  # shellcheck disable=SC1090
  [ -f "$(rp "$ENV_FILE")" ] && { set -a; . "$(rp "$ENV_FILE")"; set +a; }
  BOOTSTRAP_TIMEOUT=${BOOTSTRAP_TIMEOUT:-1800}
  return 0
}

# Commands as the crew user; `bounded "${CREW_CMD[@]}" <command>` limits one by the deadline.
CREW_CMD=(runuser -u "$CREW_USER" -- env "HOME=$(rp "$CREW_HOME")" "PATH=$CREW_PATH" "KIROCREW_PORT=$PORT" "LC_ALL=C.UTF-8")
as_crew() { "${CREW_CMD[@]}" "$@"; }

# ---- failure, deadline and signals ----

put_status() {
  aws ssm put-parameter --region "$AWS_REGION" --name "$BOOTSTRAP_STATUS_PARAMETER" --type String \
    --overwrite --value "$1" >/dev/null || warn "could not write $BOOTSTRAP_STATUS_PARAMETER"
}

json_escape() { # the text is ASCII with newlines (see `ascii`)
  local s=${1//\\/\\\\}; s=${s//\"/\\\"}; printf '%s' "${s//$'\n'/\\n}"
}

# put_failure_log <text>: the reason, as one event in this boot's `<instance id>/failure` stream of the
# construct's log group (CH-41). The stack deletes the status parameter when a first create rolls back;
# the log group is retained. Only the AWS CLI and curl, which the image ships, are used: not the
# CloudWatch agent and not a package from the first step. A failure here only warns.
put_failure_log() {
  local text=$1 who stream out
  [ -n "${LOG_GROUP_NAME:-}" ] || { warn "LOG_GROUP_NAME is not set, so the reason is not written to the log group"; return 0; }
  if who=$(IMDS_MAX_TIME=5 imds instance-id 2>/dev/null) && [ -n "$who" ]; then
    stream=$who/failure
  else
    who=$(uname -n)-$(cat "$(rp /proc/sys/kernel/random/boot_id)" 2>/dev/null || echo unknown-boot)
    stream=$who/failure
    text="the instance id could not be read from the metadata service; this stream is named from the host name and the boot id"$'\n'$text
  fi
  # A stream that exists is fine: a reboot can fail twice.
  out=$(aws logs create-log-stream --region "$AWS_REGION" --log-group-name "$LOG_GROUP_NAME" --log-stream-name "$stream" 2>&1) ||
    case $out in *ResourceAlreadyExistsException*) ;; *) warn "could not create the log stream $stream in $LOG_GROUP_NAME: $out" ;; esac
  aws logs put-log-events --region "$AWS_REGION" --log-group-name "$LOG_GROUP_NAME" --log-stream-name "$stream" \
    --log-events "[{\"timestamp\":$(date +%s%3N),\"message\":\"$(json_escape "$text")\"}]" >/dev/null ||
    warn "could not write the reason to the log stream $stream in $LOG_GROUP_NAME"
}

signal() { # signal <true|false> <reason>
  for _ in 1 2 3; do
    "$(rp /opt/aws/bin/cfn-signal)" --success "$1" --reason "$2" --stack "$STACK_NAME" \
      --resource "$ASG_LOGICAL_ID" --region "$AWS_REGION" && return 0
    nap 5
  done
  return 1
}

# fail <message>: the reason goes to the status parameter and the log group first, then the failure signal.
fail() {
  [ -n "${FAILING:-}" ] && exit 1
  FAILING=1
  trap - ERR
  set +eo pipefail
  log "BOOTSTRAP FAILED: $1"
  local last body room tail
  # The last line that reads like a refusal: a tool's own words, not this script's progress lines (a
  # timestamped "the crew user ... is refused the metadata service" is the rule working, not an error).
  last=$(grep -aiE 'error|fail|cannot|denied|refused|not found|invalid|usage:' "$(rp "$LOG_FILE")" 2>/dev/null |
    grep -av 'BOOTSTRAP FAILED' | grep -avE '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]+Z (step |the [a-z]+ user \(uid)' |
    tail -n1 | ascii | cut -c1-300)
  body="failed: $1"$'\n'"last error: ${last:-none}"$'\n'"--- end of log ---"$'\n'
  room=$((4000 - $(printf '%s' "$body" | wc -c)))
  tail=$(tail -n 40 "$(rp "$LOG_FILE")" 2>/dev/null | ascii | tail -c "$room")
  put_status "$body$tail"
  put_failure_log "$body$tail"
  # After the success signal the stack is complete: a later failure (a key rotation) only reports.
  [ -e "$(rp "$STATE/signalled")" ] ||
    signal false "$(printf '%s' "$1" | ascii | tr '\n' ' ' | cut -c1-200)" || warn "could not send the failure signal"
  exit 1
}

# The deadline is the first start plus BOOTSTRAP_TIMEOUT minus a margin, kept across reboots.
init_deadline() {
  local f; f=$(rp "$STATE/deadline")
  mkdir -p "$(rp "$STATE")"
  [ -s "$f" ] && return 0
  local t=$BOOTSTRAP_TIMEOUT
  [ "$t" -gt $((MARGIN * 2)) ] && t=$((t - MARGIN)) || t=$((t / 2))
  echo $(($(date +%s) + t)) > "$f"
}
seconds_left() {
  local f; f=$(rp "$STATE/deadline")
  [ -s "$f" ] || { echo "${KCH_DEFAULT_TIMEOUT:-3600}"; return; }
  echo $(($(cat "$f") - $(date +%s)))
}
check_deadline() { [ "$(seconds_left)" -gt 0 ] || fail "ran out of time ($(( BOOTSTRAP_TIMEOUT / 60 )) minutes minus a safety margin) while $1"; }
# bounded <command...>: runs it for at most the time left.
bounded() {
  local left rc=0; left=$(seconds_left)
  [ "$left" -gt 0 ] || fail "ran out of time before running ${1##*/}"
  timeout --kill-after=10 "$left" "$@" || rc=$?
  [ "$rc" = 124 ] && fail "ran out of time while running ${1##*/}"
  return "$rc"
}

step() { # step <name> <function>: skipped when marked done
  local m; m=$(rp "$STATE/done/$1")
  [ -e "$m" ] && { log "step $1: done earlier, skipping"; return 0; }
  log "step $1: starting"
  "$2"
  mkdir -p "$(dirname "$m")"; : > "$m"
  log "step $1: done"
}

# ---- packages, user, metadata service ----

install_packages() {
  local p
  # shellcheck disable=SC2086
  dnf install -y $BASE_PACKAGES || fail "could not install the base packages ($BASE_PACKAGES) with dnf"
  for p in ${EXTRA_PACKAGES:-}; do
    dnf install -y "$p" || warn "extra package $p could not be installed with dnf (not found?), skipping it"
  done
}

create_user() {
  id "$CREW_USER" >/dev/null 2>&1 ||
    useradd --create-home --home-dir "$CREW_HOME" --shell /bin/bash --comment "Kiro Crew gateway" "$CREW_USER" ||
    fail "could not create the $CREW_USER user"
  if id -nG "$CREW_USER" | grep -qwE 'wheel|adm|sudo|root'; then fail "$CREW_USER is in an admin group"; fi
  if grep -rqsE "^[^#]*\b$CREW_USER\b" "$(rp /etc/sudoers)" "$(rp /etc/sudoers.d)"; then fail "$CREW_USER has a sudoers entry"; fi
  mkdir_own 0755 "$(rp "$CREW_HOME/.kiro")" "$(rp "$DATA_HOME")"
  mkdir_own 0700 "$(dirname "$(rp "$LEASE_KEY")")"
}

block_imds() { # the crew user is refused the instance metadata service; root keeps it
  local uid ip tool
  uid=$(id -u "$CREW_USER") || fail "$CREW_USER does not exist, so the metadata service cannot be refused to it"
  for tool in iptables ip6tables; do
    [ $tool = iptables ] && ip=169.254.169.254 || ip=fd00:ec2::254
    $tool -w -C OUTPUT -m owner --uid-owner "$uid" -d $ip -j REJECT 2>/dev/null ||
      $tool -w -I OUTPUT 1 -m owner --uid-owner "$uid" -d $ip -j REJECT ||
      { [ $tool = iptables ] && fail "could not refuse $CREW_USER the metadata service at $ip"; warn "could not refuse $CREW_USER $ip with $tool"; }
  done
  log "the $CREW_USER user (uid $uid) is refused the instance metadata service"
}

install_imds_unit() {
  write_unit kiro-crew-host-imds-block.service "[Unit]
Description=Refuse the crew user the instance metadata service
After=local-fs.target
Before=kirocrew.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$SELF block-imds
[Install]
WantedBy=multi-user.target"
  systemctl enable kiro-crew-host-imds-block.service
  block_imds
}

write_unit() { mkdir -p "$(rp /etc/systemd/system)"; printf '%s\n' "$2" > "$(rp "/etc/systemd/system/$1")"; }

# ---- log shipping ----

setup_log_shipping() {
  local cfg=/opt/aws/amazon-cloudwatch-agent/etc/kiro-crew-host.json f
  for f in $LOG_FILE $GATEWAY_LOG; do [ -e "$(rp "$f")" ] || install -m 0640 /dev/null "$(rp "$f")"; done
  mkdir -p "$(dirname "$(rp "$cfg")")"
  cat > "$(rp "$cfg")" <<EOF
{"agent":{"run_as_user":"root"},"logs":{"logs_collected":{"files":{"collect_list":[
{"file_path":"$LOG_FILE","log_group_name":"$LOG_GROUP_NAME","log_stream_name":"{instance_id}/bootstrap"},
{"file_path":"$GATEWAY_LOG","log_group_name":"$LOG_GROUP_NAME","log_stream_name":"{instance_id}/gateway"}]}}}}
EOF
  cat > "$(rp /etc/logrotate.d/kiro-crew-host)" <<EOF
$LOG_FILE $GATEWAY_LOG {
  weekly
  rotate 4
  compress
  missingok
  copytruncate
}
EOF
  "$(rp /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl)" -a fetch-config -m ec2 -s -c "file:$cfg" ||
    warn "the CloudWatch agent did not start; the logs stay on the instance"
}

# ---- the data volume ----

imds() {
  local t
  t=$(curl -fsS --max-time "${IMDS_MAX_TIME:-0}" -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 120' http://169.254.169.254/latest/api/token) &&
    curl -fsS --max-time "${IMDS_MAX_TIME:-0}" -H "X-aws-ec2-metadata-token: $t" "http://169.254.169.254/latest/meta-data/$1"
}

volume_device() { echo "/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${DATA_VOLUME_ID//-/}"; }

attach_volume() {
  local inst state holder snap dev out
  VOLUME_SNAPSHOT=
  inst=$(imds instance-id) || fail "could not read the instance id from the metadata service"
  while :; do
    out=$(aws ec2 describe-volumes --region "$AWS_REGION" --volume-ids "$DATA_VOLUME_ID" \
      --query 'Volumes[0].[State,Attachments[0].InstanceId,SnapshotId]' --output text) || fail "could not describe volume $DATA_VOLUME_ID"
    read -r state holder snap <<< "$out"
    # A volume created from a snapshot is never formatted (see format_if_blank).
    [ "${snap:-None}" = None ] || VOLUME_SNAPSHOT=$snap
    if [ "$holder" = "$inst" ]; then log "volume $DATA_VOLUME_ID is already attached to $inst"; break; fi
    if [ "$state" = available ]; then
      aws ec2 attach-volume --region "$AWS_REGION" --volume-id "$DATA_VOLUME_ID" --instance-id "$inst" \
        --device "$DEVICE_NAME" >/dev/null || fail "could not attach volume $DATA_VOLUME_ID to $inst"
      break
    fi
    check_deadline "waiting for volume $DATA_VOLUME_ID to be available (it is $state, held by $holder)"
    nap 10
  done
  dev=$(volume_device)
  until [ -e "$(rp "$dev")" ]; do check_deadline "waiting for the device $dev"; nap 3; done
}

# format_if_blank: a filesystem is created only when blkid finds none, and never on a volume created
# from a snapshot (VOLUME_SNAPSHOT, set by attach_volume): its blocks load lazily, so a blank read
# there is not proof that the volume is blank.
format_if_blank() {
  local dev=$1 fs rc=0
  fs=$(blkid -o value -s TYPE "$dev" 2>/dev/null) || rc=$?
  if [ "$rc" = 0 ] && [ -n "$fs" ]; then log "$dev holds a $fs filesystem, keeping it"
  elif [ -n "${VOLUME_SNAPSHOT:-}" ] && { [ "$rc" = 0 ] || [ "$rc" = 2 ]; }; then
    fail "volume $DATA_VOLUME_ID was created from snapshot $VOLUME_SNAPSHOT but blkid finds no filesystem on $dev: not formatting it. Wait and retry, or check the snapshot"
  elif [ "$rc" = 0 ] || [ "$rc" = 2 ]; then log "$dev holds no filesystem, creating one"; mkfs.xfs -q -L "$FS_LABEL" "$dev" || fail "could not create a filesystem on $dev"
  else fail "blkid failed on $dev (status $rc), not formatting it"; fi
}

# snapshot_if_version_changed: read the volume's version file read-only, and snapshot before any write.
snapshot_if_version_changed() {
  local dev=$1 old
  mkdir -p "$(rp "$DATA_MOUNT")"
  if mountpoint -q "$DATA_MOUNT"; then
    old=$(cat "$(rp "$VERSION_FILE")" 2>/dev/null) || old=
  else
    mount -o ro,norecovery "$dev" "$DATA_MOUNT" || fail "could not mount $dev read-only"
    old=$(cat "$(rp "$VERSION_FILE")" 2>/dev/null) || old=
    umount "$DATA_MOUNT" || fail "could not unmount $DATA_MOUNT"
  fi
  old=$(printf '%s' "$old" | tr -d '[:space:]')
  if [ -n "$old" ] && [ "$old" != "$KIRO_CREW_VERSION" ]; then
    local m; m=$(rp "$STATE/done/snapshot-$old-$KIRO_CREW_VERSION")
    if [ -e "$m" ]; then log "the snapshot for $old to $KIRO_CREW_VERSION exists"; return 0; fi
    log "the volume was last used by $old, this is $KIRO_CREW_VERSION: snapshotting it"
    aws ec2 create-snapshot --region "$AWS_REGION" --volume-id "$DATA_VOLUME_ID" \
      --description "kiro-crew-host: before $old to $KIRO_CREW_VERSION" \
      --tag-specifications "ResourceType=snapshot,Tags=[{Key=KiroCrewHost,Value=$CONSTRUCT_PATH},{Key=from,Value=$old},{Key=to,Value=$KIRO_CREW_VERSION}]" \
      --query SnapshotId --output text || fail "could not snapshot volume $DATA_VOLUME_ID before the upgrade from $old to $KIRO_CREW_VERSION"
    mkdir -p "$(dirname "$m")"; : > "$m"
  fi
}

mount_data() {
  local dev=$1 uuid
  uuid=$(blkid -o value -s UUID "$dev") || fail "could not read the UUID of $dev"
  grep -v '# kiro-crew-host' "$(rp /etc/fstab)" > "$(rp /etc/fstab).new" 2>/dev/null || true
  {
    echo "UUID=$uuid $DATA_MOUNT xfs defaults,nofail 0 2 # kiro-crew-host"
    echo "$DATA_MOUNT/crew $DATA_HOME none bind,nofail,x-systemd.requires-mounts-for=$DATA_MOUNT 0 0 # kiro-crew-host"
  } >> "$(rp /etc/fstab).new"
  mv "$(rp /etc/fstab).new" "$(rp /etc/fstab)"
  systemctl daemon-reload
  mkdir -p "$(rp "$DATA_MOUNT")" "$(rp "$DATA_HOME")"
  mountpoint -q "$DATA_MOUNT" || mount "$DATA_MOUNT" || fail "could not mount $DATA_MOUNT"
  mkdir_own 0700 "$(rp "$DATA_MOUNT/crew")"
  mountpoint -q "$DATA_HOME" || mount "$DATA_HOME" || fail "could not bind-mount $DATA_HOME"
}

setup_volume() {
  local dev; dev=$(volume_device)
  attach_volume
  format_if_blank "$dev"
  snapshot_if_version_changed "$dev"
  mount_data "$dev"
}

# ---- installs, as crew ----

download_as_crew() { # download_as_crew <url> <file> <what>
  as_crew mkdir -p "$(dirname "$2")"
  bounded "${CREW_CMD[@]}" curl -fsSL --proto '=https' --tlsv1.2 --retry 3 "$1" -o "$2" || fail "could not download $3 from $1"
}
sha256_of() { sha256sum "$1" | cut -d' ' -f1; }
cache_dir() { rp "$CREW_HOME/.cache/kiro-crew-host"; }

install_kiro_crew() {
  local sh got rc=0; sh=$(cache_dir)/cli.sh
  download_as_crew "$INSTALLER_URL" "$sh" "the Kiro Crew installer"
  if [ -n "${INSTALLER_SHA256:-}" ] && [ "$(sha256_of "$sh")" != "$INSTALLER_SHA256" ]; then
    got=$(sha256_of "$sh"); rm -f "$sh"
    fail "the Kiro Crew installer's SHA-256 is $got, not the $INSTALLER_SHA256 that installerSha256 pins: refusing to run it"
  fi
  bounded "${CREW_CMD[@]}" sh "$sh" --version "$KIRO_CREW_VERSION" || rc=$?
  # Exit 3 means the host cannot run Kiro Crew's own engine, which agent.kas_bundle needs.
  [ "$rc" != 3 ] || fail "the Kiro Crew installer exited with status 3: Kiro Crew's own engine cannot run on this host, which agent.kas_bundle needs"
  [ "$rc" = 0 ] || fail "the Kiro Crew installer exited with status $rc"
  got=$(as_crew kirocrew --version 2>&1 | tail -n1) || true
  [ "${got##* }" = "$KIRO_CREW_VERSION" ] || fail "kirocrew --version says \"$got\", not $KIRO_CREW_VERSION"
  log "installed $got"
}

install_kiro_cli() {
  local arch zip url got
  case "$(uname -m)" in x86_64) arch=x86_64 ;; aarch64) arch=aarch64 ;; *) fail "kiro-cli has no build for $(uname -m)" ;; esac
  url=$KIRO_CLI_BASE_URL/$KIRO_CLI_VERSION/kirocli-$arch-linux-musl.zip
  zip=$(cache_dir)/kirocli.zip
  download_as_crew "$url" "$zip" "kiro-cli"
  got=$(sha256_of "$zip")
  [ "$got" = "$KIRO_CLI_SHA256" ] || { rm -f "$zip"; fail "the kiro-cli zip's SHA-256 is $got, not the $KIRO_CLI_SHA256 that kiroCliSha256 pins: refusing to install it"; }
  # The installer's options differ between releases, and upstream tolerates a nonzero exit, then verifies.
  # shellcheck disable=SC2016
  bounded "${CREW_CMD[@]}" sh -c 'cd "$1" && rm -rf kirocli && unzip -o -q kirocli.zip && export KIRO_CLI_NO_MODIFY_PATH=1 &&
    { ./kirocli/install.sh </dev/null || ./kirocli/install.sh --no-confirm </dev/null; }' sh "$(dirname "$zip")" ||
    warn "the kiro-cli installer returned nonzero, checking the binary"
  # shellcheck disable=SC2016
  got=$(as_crew sh -c '"$HOME/.local/bin/kiro-cli" --version' 2>&1 | tail -n1) || true
  case "$got" in *"$KIRO_CLI_VERSION"*) log "installed $got" ;; *) fail "kiro-cli did not install: \"$got\" does not name $KIRO_CLI_VERSION" ;; esac
}

install_mise() {
  local asset want got bin; bin=$(rp "$CREW_HOME/.local/bin")
  case "$(uname -m)" in x86_64) asset=x64; want=$MISE_SHA256_X64 ;; aarch64) asset=arm64; want=$MISE_SHA256_ARM64 ;; *) fail "mise has no build for $(uname -m)" ;; esac
  download_as_crew "https://github.com/jdx/mise/releases/download/v$MISE_VERSION/mise-v$MISE_VERSION-linux-$asset" "$bin/mise.download" mise
  got=$(sha256_of "$bin/mise.download")
  [ "$got" = "$want" ] || { rm -f "$bin/mise.download"; fail "mise v$MISE_VERSION's SHA-256 is $got, not the published $want: refusing to install it"; }
  # shellcheck disable=SC2016
  as_crew sh -c 'chmod 0755 "$1/mise.download" && mv "$1/mise.download" "$1/mise"' sh "$bin" || fail "could not install mise"
  if ! grep -qs 'mise activate' "$(rp "$CREW_HOME/.bashrc")"; then
    # shellcheck disable=SC2016
    as_crew sh -c 'echo "eval \"\$(\$HOME/.local/bin/mise activate bash)\"" >> "$HOME/.bashrc"'
  fi
  log "installed mise $MISE_VERSION"
}

# ---- the key and the config ----

# write_keys: reads the secret as root and writes the lease key file and the data home's .env.
write_keys() {
  local out name value tmp env
  mountpoint -q "$DATA_HOME" || fail "the data home $DATA_HOME is not mounted, so the key is not written"
  out=$(aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$API_KEY_SECRET_ARN" \
    --query '[Name,SecretString]' --output text) || fail "could not read the secret $API_KEY_SECRET_ARN"
  IFS=$'\t' read -r name value <<< "$out"
  out=
  value=$(printf '%s' "${value:-}" | tr -d '[:space:]')
  if [ -z "$value" ] || [ "$value" = None ]; then fail "the Crew API key secret ${name:-$API_KEY_SECRET_ARN} is empty: $EXPLAIN"; fi
  tmp=$(rp "$LEASE_KEY").new
  (umask 077; printf '%s\n' "$value" > "$tmp")
  chown "$CREW_USER:$CREW_USER" "$tmp"; chmod 0400 "$tmp"; mv -f "$tmp" "$(rp "$LEASE_KEY")"
  env=$(rp "$DATA_HOME/.env")
  (umask 077; { grep -v '^KIRO_API_KEY=' "$env" 2>/dev/null || true; printf 'KIRO_API_KEY=%s\n' "$value"; } > "$env.new")
  chown "$CREW_USER:$CREW_USER" "$env.new"; chmod 0600 "$env.new"; mv -f "$env.new" "$env"
  value=
  log "wrote the Crew API key to $LEASE_KEY and $DATA_HOME/.env"
}

configure_crew() {
  local kv
  for kv in "tunnel.relay_lease_credential $LEASE_KEY" "tunnel.relay_lease_token_type API_KEY" \
    "tunnel.relay_lease_region $KIRO_REGION" "agent.kas_api_key_sign_in true" "agent.kas_bundle true"; do
    # shellcheck disable=SC2086
    as_crew kirocrew config set $kv || fail "kirocrew config set ${kv%% *} failed"
  done
}

# ---- the gateway and the relay lease ----

install_gateway_unit() {
  write_unit kirocrew.service "[Unit]
Description=Kiro Crew gateway
After=network-online.target kiro-crew-host-imds-block.service
Wants=network-online.target
Requires=kiro-crew-host-imds-block.service
RequiresMountsFor=$DATA_MOUNT $DATA_HOME
[Service]
Type=simple
User=$CREW_USER
Group=$CREW_USER
WorkingDirectory=$CREW_HOME
Environment=HOME=$CREW_HOME
Environment=PATH=$CREW_HOME/.local/bin:$CREW_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin
Environment=KIROCREW_PORT=$PORT
ExecStart=$CREW_HOME/.local/bin/kirocrew gateway
Restart=on-failure
RestartSec=10
TimeoutStopSec=120
LimitCORE=0
StandardOutput=append:$GATEWAY_LOG
StandardError=inherit
[Install]
WantedBy=multi-user.target"
  systemctl daemon-reload
  systemctl enable kirocrew.service
}

# tunnel_status: connected, refused (the relay refused the lease), waiting or unreadable.
tunnel_status() {
  local url tok body
  url=$(as_crew kirocrew token 2>/dev/null) || { printf 'unreadable\tkirocrew token failed: is the gateway running?\n'; return 0; }
  tok=$(printf '%s\n' "$url" | sed -n 's/.*[?&]token=\([^&[:space:]]*\).*/\1/p' | head -n1)
  [ -n "$tok" ] || { printf 'unreadable\tkirocrew token printed no token\n'; return 0; }
  body=$(curl -fsS --max-time 15 "http://127.0.0.1:$PORT/api/tunnel/status?token=$tok" 2>/dev/null) ||
    { printf 'unreadable\t/api/tunnel/status did not answer\n'; return 0; }
  printf '%s' "$body" | python3 -c '
import json, re, sys
try:
    d = json.load(sys.stdin)
    state = str(d["state"])
    err = " ".join(str(d.get("error") or "").split())
except Exception:
    print("unreadable\tthe tunnel status is not JSON with a state"); sys.exit()
if state == "connected":
    kind = "connected"
elif state == "error" or re.search(r"the lease service refused", err):
    kind = "refused"
else:
    kind = "waiting"
print(kind + "\t" + state + ": " + err)'
}

wait_connected() {
  local kind detail=
  while :; do
    check_deadline "waiting for the relay lease (last status: ${detail:-the gateway did not answer})"
    if curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:$PORT/"; then
      IFS=$'\t' read -r kind detail <<< "$(tunnel_status)"
      log "tunnel status: $kind: $detail"
      case "$kind" in
        connected) return 0 ;;
        refused) fail "the relay refused the lease ($detail). In AWS Console → Kiro → Shared Crew check that the Crew API key on the Other hosts tab is not revoked and that kiroRegion ($KIRO_REGION) is the Region of the crew's Kiro profile, and that MCP tools are On in AWS Console → Kiro → Controls" ;;
      esac
    else
      detail="the gateway does not answer on 127.0.0.1:$PORT"
    fi
    nap 5
  done
}

publish_connected() {
  local kind v=0
  load_env
  IFS=$'\t' read -r kind _ <<< "$(tunnel_status)"
  [ "$kind" = connected ] && v=1
  aws cloudwatch put-metric-data --region "$AWS_REGION" --namespace "$METRIC_NAMESPACE" --metric-name Connected \
    --dimensions "ConstructId=$CONSTRUCT_ID" --value "$v" --unit Count || { echo "could not put the Connected metric" >&2; return 1; }
}

install_metric_timer() {
  write_unit kiro-crew-host-metric.service "[Unit]
Description=Publish the Kiro Crew Connected metric
[Service]
Type=oneshot
ExecStart=$SELF publish-connected"
  write_unit kiro-crew-host-metric.timer "[Unit]
Description=Publish the Kiro Crew Connected metric every minute
[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=1s
[Install]
WantedBy=timers.target"
  systemctl daemon-reload
  systemctl enable --now kiro-crew-host-metric.timer
}

finish() {
  printf '%s\n' "$KIRO_CREW_VERSION" > "$(rp "$VERSION_FILE")"
  put_status "connected: $KIRO_CREW_VERSION $(date -u +%FT%TZ)"
  signal true "the crew is connected" || fail "could not send the success signal to CloudFormation"
  : > "$(rp "$STATE/signalled")"
  install_metric_timer
}

# ---- the sequence ----

run() {
  set -Eeuo pipefail
  load_env
  mkdir -p "$(rp "$STATE")" "$(dirname "$(rp "$LOG_FILE")")"
  exec >> "$(rp "$LOG_FILE")" 2>&1
  trap 'fail "step failed near line $LINENO: $BASH_COMMAND"' ERR
  init_deadline
  log "=== kiro-crew-host run, Kiro Crew $KIRO_CREW_VERSION, $(seconds_left)s to the deadline ==="
  step packages install_packages
  step user create_user
  step imds install_imds_unit
  step log-shipping setup_log_shipping
  step volume setup_volume
  step kiro-crew install_kiro_crew
  step kiro-cli install_kiro_cli
  step mise install_mise
  write_keys
  configure_crew
  step gateway-unit install_gateway_unit
  systemctl start kirocrew.service || fail "could not start kirocrew.service"
  if [ -e "$(rp "$STATE/signalled")" ]; then log "set up earlier: the gateway is started, nothing to signal"; return 0; fi
  wait_connected
  finish
  log "=== the crew is up ==="
}

bootstrap() {
  load_env
  mkdir -p "$(rp "$STATE")"
  init_deadline
  write_unit kiro-crew-host-bootstrap.service "[Unit]
Description=Kiro Crew host bootstrap, resumed after a reboot
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
RemainAfterExit=yes
TimeoutStartSec=infinity
ExecStart=$SELF run
[Install]
WantedBy=multi-user.target"
  systemctl daemon-reload
  systemctl enable kiro-crew-host-bootstrap.service
  systemctl start --no-block kiro-crew-host-bootstrap.service
}

main() {
  case "${1:-}" in
    bootstrap) bootstrap ;;
    run) run ;;
    write-keys) load_env; set -e; write_keys ;;
    publish-connected) publish_connected ;;
    block-imds) block_imds ;;
    tunnel-status) load_env; tunnel_status ;;
    *) echo "usage: kiro-crew-host bootstrap|run|write-keys|publish-connected|block-imds|tunnel-status" >&2; exit 2 ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
