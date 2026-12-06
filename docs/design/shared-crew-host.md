# Design document: Shared Kiro Crew host on one EC2 instance

## Context and scope

[Kiro Crew](https://kiro.dev/crew/) is an open-source agent workspace: a gateway that runs agent sessions, memory, skills and scheduled jobs on a machine you choose. Kiro Crew 0.14.0, released on 30 November 2026, added **shared crews**: one crew a whole team works in, with its own identity, a health view in the AWS Console, remote access from the Kiro Crew desktop app through the Kiro relay, and per-person attribution. An administrator creates the crew and its Crew API key in **AWS Console → Kiro → Shared Crew**; the owner of the host connects it with the key; teammates sign in with their own Kiro logins and find the crew in the app's crew switcher.

Hosting one is a manual procedure today. The [shared crew guide](https://kiro.dev/docs/crew/shared-crews/) asks for a machine used only by the crew, suggests an Amazon Linux 2023 EC2 instance with 4 vCPUs and 16 GB reached through Session Manager, and then has the owner install Kiro Crew, write the key into two files, set the relay lease settings, turn on remote control and restart. Nothing of that is versioned, reviewed or repeatable.

This project builds **`cdk-shared-kiro-crew-host`**, a published AWS CDK construct library whose construct `SharedKiroCrewHost` turns that procedure into one `cdk deploy`: an instance that installs a pinned Kiro Crew release, connects to its shared crew with the key from Secrets Manager, keeps the crew's state on its own volume, and fails the deployment when the crew does not come up. The first user is the deployment in [nikovirtala/my-shared-kiro-crew](https://github.com/nikovirtala/my-shared-kiro-crew).

### Prior art

- **`kirocrew cloud launch`**, Kiro Crew's own launcher ([Running 24/7](https://kiro.dev/docs/crew/running-24-7/)): an interactive wizard that deploys the template `src/kiro_crew/cloud/templates/kirocrew-ec2.yaml` from the [Kiro Crew repository](https://github.com/kirodotdev/KiroCrew) for a **personal** crew. It is the reference for the instance: no inbound ports, IMDSv2 with a hop limit of 1, an encrypted root volume, a role capped by a pre-created permissions boundary, a bootstrap that survives a patch reboot, and a WaitCondition that rolls back with the tail of the setup log.
- **[`@raindancers/raindancers-crew`](https://github.com/raindancers/raindancers-crew)**, the only CDK construct for Kiro Crew we found (npm, Apache-2.0). A port of the template above, plus Fargate, backup-to-S3 and webhook constructs. At 0.0.8, last released on 5 October 2026: it predates shared crews, builds Kiro Crew from a git clone on the instance, downloads the `latest` kiro-cli without a pinned version or checksum, publishes no jsii targets, and leaves kiro-cli's sign-in to a person.
- **[4regab/kirocrew-ec2](https://github.com/4regab/kirocrew-ec2)**, described in [My Always-On Agent](https://builder.aws.com/content/3GxUnzSWeg764Sa8Kf6P3mIiyk2/my-always-on-agent-running-kiro-crew-247-on-cheap-ec2): a Spot Auto Scaling group of one instance whose state lives on a persistent encrypted EBS volume that a replacement instance takes over. The volume handover is the idea this design builds on.
- **[Command your Cloud-Hosted Agent Fleet with Kiro Crew](https://builder.aws.com/content/3LhjiMBKhQuUnt63Hl2HhJ21Zuv/command-your-cloud-hosted-agent-fleet-with-kiro-crew)**: the same EC2 and Session Manager procedure done by hand for a remote (non-shared) crew.

### Sources

- Kiro Crew docs: [Shared Kiro Crew](https://kiro.dev/docs/crew/shared-crews/), [Multi-instance](https://kiro.dev/docs/crew/features/multi-instance/), [Running 24/7](https://kiro.dev/docs/crew/running-24-7/), [0.14 changelog](https://kiro.dev/changelog/crew/0-14/), [Shared Kiro Crew blog](https://kiro.dev/blog/crew-for-teams/)
- Kiro Crew repository, read at commit `425834ce` (version 0.16.0), and at the `v0.14.2` tag for what task 1.2 pins: `src/kiro_crew/docs/remote-crew.md` ("Hosting this Crew on the relay", "Behind a firewall or proxy"), `src/kiro_crew/docs/secrets-vault.md`, `src/kiro_crew/config/integration_sections.py` (`tunnel.relay_lease_credential`), `src/kiro_crew/config/sections_agent.py` (`agent.kas_api_key_sign_in`), `cli.sh`, `src/kiro_crew/cloud/templates/kirocrew-ec2.yaml`, `src/kiro_crew/cloud/sizes.py`
- Kiro docs: [Supported regions](https://kiro.dev/docs/enterprise/supported-regions/), [Authentication](https://kiro.dev/docs/getting-started/authentication/)
- AWS: [AutoScalingRollingUpdate policy](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-attribute-updatepolicy.html), [Data Lifecycle Manager](https://docs.aws.amazon.com/ebs/latest/userguide/snapshot-lifecycle.html)

## Why a design doc

Three things are not obvious. First, the line between what a stack can own and what only the Kiro console can do: the crew, its key, its users and the MCP control have no API we can find. Second, how an upgrade replaces the instance without losing the crew's memory, skills and sessions, when the volume that holds them can only be attached to one instance at a time and CloudFormation normally creates the replacement before it deletes the old one. Third, how much the crew's identity can be protected on a host whose agent runs shell commands: Kiro Crew's own remote crew doc says that when the key runs the crew's chats, anyone who can chat on the crew can read it. Each of these has workable answers with different costs, and a prior-art construct exists that we are choosing not to build on.

## Goals and non-goals

### Goals

- One `cdk deploy` gives a shared crew that shows **Healthy** and **Connected** in the Kiro console, with no step on the instance done by hand.
- Kiro Crew is pinned to an exact release; upgrading is changing one property and deploying.
- The crew's state (memory, skills, schedules, sessions, its secrets vault) survives an upgrade, a replaced instance and a failed upgrade's rollback, and is backed up.
- No inbound ports: the owner administers the host through Session Manager, teammates reach the crew through the Kiro relay.
- A deployment whose crew does not come up fails and rolls back, with the reason in the stack events.
- The construct is usable from TypeScript and published under a jsii-compatible API.

### Non-goals

- **Creating the shared crew, its Crew API key or its users.** These are console steps today; the construct takes the key as a secret (Q-1).
- **Personal crews.** A personal crew signs in with a person's own Kiro login and could share most of this construct. It is left out so the construct has one identity model and its name stays true; `kirocrew cloud launch` serves personal crews.
- **Several crews, or high availability.** One construct hosts one crew on one instance in one Availability Zone. A crew is one gateway, and the crew's state is a single-writer SQLite data home.
- **Spot capacity.** The Auto Scaling group this design uses would allow it, as in 4regab/kirocrew-ec2, but an interruption ends every running session; it can come later as a property.
- **Containers.** Kiro Crew ships an image, but its own docs say a Shared Crew pod under the Restricted Pod Security Standard has no inner sandbox and the container becomes the only boundary.
- **Networking.** The consumer passes a VPC and the subnet to use; the construct creates no VPC, NAT or endpoints.
- **The crew's own accounts** in GitHub, Jira and elsewhere. They are configured inside the crew by its owner.

## Overview

`SharedKiroCrewHost` creates an Auto Scaling group of exactly one Amazon Linux 2023 instance in one subnet, a separate encrypted EBS **data volume** in that subnet's Availability Zone, an instance role capped by a permissions boundary, a security group with no inbound rules, a log group, and a Data Lifecycle Manager policy that snapshots the data volume daily. The consumer passes a Secrets Manager secret that holds the Crew API key, the Region of their Kiro profile, and the Kiro Crew version.

At boot the instance refuses the `crew` user's access to the instance metadata service, attaches the data volume to itself and mounts it at the crew's default data home, `~/.kiro/crew` of a dedicated `crew` user that has no sudo. It installs the pinned release with Kiro Crew's own installer (`cli.sh --version <version>`), which verifies a signed manifest and the wheel's SHA-256, and a pinned kiro-cli beside it, plus mise and any `extraPackages` for the agents' own work. It reads the key from Secrets Manager and writes it twice, as the guide prescribes: to a file named by `tunnel.relay_lease_credential`, so the crew leases its place on the relay, and to the data home's `.env` as `KIRO_API_KEY` with `agent.kas_api_key_sign_in` on, so both the crew's own engine and kiro-cli run chats with it. It installs the gateway as a systemd service, waits until the gateway serves and the relay lease is connected, and then signals CloudFormation. No signal within the timeout fails the deployment, and the reason waits in an SSM parameter. Once up, the host publishes a "connected" metric every minute, which an alarm and a consumer's smoke checks read.

Every change to the instance's launch configuration, a version bump included, is a **rolling update with no instance kept in service**: the group terminates the old instance, which first waits up to 15 minutes for running sessions to finish and then releases the data volume, and launches the new one, which attaches it. A new version first snapshots the volume, so a version that migrates the data home and then fails can be rolled back to a known copy.

The weakest part is that last path. A failed upgrade rolls back by booting the previous version on a data home the new version may already have migrated, and we have found no statement from Kiro Crew about whether its data home, or a `kirocrew snapshot` bundle, is readable by an older release (Q-4). The pre-upgrade snapshot bounds the damage, but restoring it is a deploy with `dataVolumeSnapshotId` after the failed rollback is cleared (EX-4). A second weakness is that "Connected" is read from the gateway's local tunnel status endpoint, an internal API a release can change, not from the console's health view, which has no API (Q-5).

## Detailed design

### What the construct owns, and what stays with a person

| Step | Who | Why |
| --- | --- | --- |
| Create the crew in **AWS Console → Kiro → Shared Crew** | Administrator, once | No API or CloudFormation resource that we can find (Q-1) |
| Create the Crew API key on the crew's **Other hosts** tab | Administrator, once per key | The console shows the key once |
| Put the key in the Secrets Manager secret | Administrator, once per key | The value never passes through a template or a pipeline |
| Turn MCP tools **On** in **AWS Console → Kiro → Controls** | Administrator, once | Without it the crew's scheduled jobs, sub-agents and memory are missing with no error |
| Add teammates on the crew's **Users** tab | Administrator | Users come from IAM Identity Center |
| Everything on the instance | The construct | |

The README lists these steps, and the bootstrap's failure message names the missing one when the secret is empty or the lease is refused.

### Regions

Two Regions are in play and they are independent. The **Kiro profile Region** (US East (N. Virginia) or Europe (Frankfurt)) is where the crew is created and where its relay lease is taken; the key names no Region, so a crew outside `us-east-1` must set `tunnel.relay_lease_region`, or its lease goes to `us-east-1` and is refused. The **host Region** is wherever the stack is deployed. The construct takes `kiroRegion` as an enum of the Regions Kiro Crew's remote crew doc lists for `tunnel.relay_lease_region` (`us-east-1`, `eu-central-1`, `eu-west-1`; the public shared crew page names only the first two) and always writes it, so the lease Region is explicit even when it is the default. The console's commands also set `tunnel.relay_lease_url` to `https://management.<region>.kiro.dev/`; in 0.16.0 an empty URL is derived from the lease Region, so the construct leaves it unset.

### The instance and its user

| Property | Default | Trade-off |
| --- | --- | --- |
| Image | Latest Amazon Linux 2023 for the architecture, looked up once and cached in `cdk.context.json` | A plain SSM-parameter image is resolved on every deploy, so an unrelated deploy after AWS publishes an image would replace the instance and cut every session; a cached lookup changes only when the consumer resets the context. CDK records the account id in that context entry, so a public repository passes an AMI id, the `machineImageId` property, instead |
| Architecture, type | `arm64`, `m7g.xlarge` (4 vCPU, 16 GiB) | The guide's starting size, non-burstable; upstream's light tier is `t4g.xlarge` with the same memory |
| Root volume | 30 GiB gp3, encrypted | The OS and the installed release only; state lives on the data volume |
| Metadata | IMDSv2 required, hop limit 1, and the instance metadata service refused to the `crew` user by a firewall rule | The hop limit stops containers, not processes on the host; the gateway needs no AWS credentials, so the agent gets none (see Cross-cutting concerns) |
| OS user | `crew`, no sudo, no login shell for people | The agent runs shell commands as this user; on Amazon Linux `ec2-user` has passwordless sudo |
| Tools for agents | mise for `crew`, and `extraPackages` installed with dnf at bootstrap | Agents install their projects' toolchains in the user's home without sudo; system packages are chosen in code (ADR `mfajprbk`) |

### Installing a pinned release

The bootstrap runs Kiro Crew's channel installer with `--version <kiroCrewVersion>` as the `crew` user. The installer verifies the channel manifest's RSA-SHA256 signature against a key pinned in the script and the wheel's SHA-256 against the signed digest, installs from prebuilt wheels only, and provisions its own Python with a SHA-256-pinned `uv`. That makes three choices for us:

- **A release wheel, not a source build.** Upstream's template and raindancers-crew clone the repository and build the dashboard on the instance, which takes five to six minutes and needs Node.js on the host. The release wheel carries the built dashboard.
- **The installer script itself** comes from `https://download.crew.kiro.dev/cli.sh` over TLS. Its contents are not pinned, but everything it installs is verified against keys and digests inside it. A property can pin its SHA-256 (Q-3).
- **kiro-cli as well.** With `agent.kas_api_key_sign_in`, chats can run on Kiro Crew's own engine signed in with the Crew API key; kiro-cli is installed beside it at `kiroCliVersion`, verified against a pinned SHA-256 as upstream's template does, and reads the same key from `KIRO_API_KEY` (ADR `s1yvq01m`). Amazon Linux 2023's glibc decides the build; upstream's template uses the musl build there.

The installer leaves the release in `~/.kiro/crew-venv` on the root volume, outside the data home, so a new instance always starts from a clean install of exactly one version.

### Secrets

The consumer passes `apiKeySecret: secretsmanager.ISecret`. The construct grants the instance role `secretsmanager:GetSecretValue` on that secret (and `kms:Decrypt` on its key, when it has a customer managed one) and nothing else in Secrets Manager. At boot, the key is written to `/var/lib/crew/lease-key` (mode 0400, owned by `crew`) for `tunnel.relay_lease_credential` with `tunnel.relay_lease_token_type = API_KEY`, and to `~/.kiro/crew/.env` as `KIRO_API_KEY`. A file path rather than a `secret://` reference: the vault would keep the lease copy away from the agent's file reads, but `kirocrew secrets import --apply`, its only command-line way in, moves just the Jira and channel secrets, and the same key must sit in `.env` as `KIRO_API_KEY` anyway, readable by the agent. Moving the lease copy into the vault would protect nothing while the chats run on the key.

Rotating the key is: create a new key in the console, update the secret, run the construct's SSM document `<name>-refresh-key` (which rewrites both files and restarts the gateway), then delete the old key in the console (Q-6).

### State: the data volume and its handover

The data home holds the crew's config, `.env`, secrets vault, memory database with its downloaded memory-search model (about 610 MB), skills, schedules and sessions. It lives on a gp3 volume (default 50 GiB, encrypted, `RemovalPolicy.RETAIN`) created in the subnet's Availability Zone and tagged with the construct's id. It is mounted at the default data home path, so no `KIROCREW_HOME` override is needed. The bootstrap creates a filesystem on it only when it has none, so a later boot never formats a crew's data.

`dataVolumeSnapshotId` creates the volume from a snapshot. Changing it replaces the volume (the old one is retained, detached), and the role's volume-scoped permissions follow the new volume's ARN. That property is how a snapshot is restored (EX-4) and how a stack recreated after deletion picks up the crew it had.

The volume is attached by the instance, not by CloudFormation. An `AWS::EC2::VolumeAttachment` cannot move a volume during a replacement: CloudFormation creates the new instance and its attachment first and deletes the old ones only after the new instance has succeeded, so the new attachment would fail on a volume still in use. Instead:

1. The launch template's user data waits until the volume is `available`, attaches it to its own instance id, and waits for the device.
2. The Auto Scaling group has `MinSize = MaxSize = DesiredCapacity = 1` and an `AutoScalingRollingUpdate` policy with `MinInstancesInService = 0` and `MaxBatchSize = 1`. A rolling update does not launch new instances before terminating existing ones, so the old instance releases the volume first. The policy suspends `HealthCheck`, `ReplaceUnhealthy`, `AZRebalance`, `AlarmNotification` and `ScheduledActions` while it runs, as AWS recommends, so the group does not replace an instance mid-bootstrap.
3. The group's creation and update wait for one resource signal, sent by the bootstrap when the crew is up (below). The update's `PauseTime` is `bootstrapTimeout`, which CloudFormation caps at one hour.

A termination lifecycle hook holds the old instance until the crew is idle (ADR `q27z7nc7`). When the instance's lifecycle state turns to terminating, a root timer stops new sessions where Kiro Crew allows it, waits until `kirocrew status` reports no running session, and completes the hook; the hook's 15-minute heartbeat timeout continues the termination anyway. On shutdown, systemd stops the gateway before the volume is unmounted, so a volume released by a terminated instance holds a cleanly closed data home.

```text
deploy (version 0.16.0 → 0.17.0)
  ASG rolling update ── terminate old instance ── volume becomes available
                    └─ launch new instance
                         attach volume ─ snapshot "pre-0.17.0" ─ mount ─ install 0.17.0
                         write key files ─ start service ─ wait: serving + lease connected
                         cfn-signal SUCCESS ───────────────▶ update complete
                         (no signal in time) ──────────────▶ rollback: launch 0.16.0, attach, start
```

The version that last ran is recorded in a file at the root of the volume, outside the data home, not in a tag. A new instance whose version differs snapshots the still-unmounted volume before mounting it, tagged with both versions. Because the previous instance's gateway stopped at shutdown, that snapshot is consistent.

Two kinds of backup cover the time between upgrades. A systemd timer runs `kirocrew snapshot --purpose backup --keep 7` daily, which uses SQLite's backup API for a consistent copy of the committed state and writes a portable bundle into the data home's `snapshots` directory; Kiro Crew's own docs recommend it before an upgrade and say nothing takes one automatically. Data Lifecycle Manager then snapshots the volume daily and keeps 14 (both properties): those EBS snapshots are crash-consistent for the live databases, but carry the consistent bundles inside them. A bundle restores one component with `kirocrew restore`; an EBS snapshot restores the whole volume with `dataVolumeSnapshotId`.

The instance role may call:

| Action | Resource |
| --- | --- |
| `ec2:AttachVolume` | The data volume's ARN, and instances carrying the construct's tag |
| `ec2:CreateSnapshot` | The data volume's ARN, and `arn:aws:ec2:<region>::snapshot/*` |
| `ec2:CreateTags` | `arn:aws:ec2:<region>::snapshot/*`, only with `ec2:CreateAction = CreateSnapshot` |
| `ec2:DescribeVolumes` | `*` (it has no resource-level permissions) |
| `secretsmanager:GetSecretValue` | The given secret (and `kms:Decrypt` on its key, when customer managed) |
| `ssm:PutParameter` | The construct's bootstrap-status parameter |
| `autoscaling:CompleteLifecycleAction` | The construct's own group |
| `cloudformation:SignalResource` | The construct's stack: `cfn-signal` runs with the role's credentials, and the group's creation and update wait for its signal |
| `cloudwatch:PutMetricData` | `*`, only with `cloudwatch:namespace = KiroCrewHost` |
| CloudWatch Logs writes (`logs:CreateLogStream`, `logs:PutLogEvents`) | The construct's log group (its ARN ends in `:*`, so it covers every stream, the bootstrap's `<instance id>/failure` included, CH-41). The CloudWatch agent needs no more: it creates its stream and puts events, and calls `logs:DescribeLogGroups` and `logs:PutRetentionPolicy` only when its configuration sets `retention_in_days`, which the bootstrap's does not (the log group carries the retention) |
| `AmazonSSMManagedInstanceCore` | As Session Manager requires |

The group also replaces an instance that fails its EC2 status checks, in the same Availability Zone, because the volume can only follow there.

### What the bootstrap settled

Task 1.2 read Kiro Crew's source and ran its installers, and settled these questions the design left open. The release is the newest one the stable channel's signed manifest serves to `cli.sh --version`, **0.14.2** on 6 December 2026; the repository's `main` is at 0.16.0, but no stable manifest for 0.14.3 or later exists yet, so the construct's examples pin 0.14.2.

- **Connected.** `GET /api/tunnel/status` answers `{"state", "url", "error", "uptime", "reconnect_attempt", "reason"}` and needs a dashboard credential: `?token=` with the link token that `kirocrew token` prints (a bearer header is accepted only on `/v1/` paths). The token is minted as `crew`, once per read, because the route verifies that the caller owns the gateway. The lease is **connected** when `state` is `connected` (`url` holds the relay address then). It is **refused** when `state` is `error` (the lease service answered 401, or the crew's identity is disabled: the client stopped) or when `error` begins "the lease service refused" while `state` stays `reconnecting` (an `AccessDeniedException`: remote access off for the account, or a key the service does not accept; the client retries after 15 minutes). Anything else is waiting: `starting`, or `reconnecting` with the reason for the retry. A key file that does not exist yet reads as waiting. The bootstrap fails at once on a refusal and at the deadline on waiting. The `cannot_host_yet` flag exists in the client's snapshot, but the endpoint does not return it.
- **The lease credential.** A file named by `tunnel.relay_lease_credential` works with `tunnel.relay_lease_token_type = API_KEY`: the client reads the file, which must hold one line of printable ASCII, on every renewal. A Shared Crew with its key set hosts without `remote-control on`.
- **The engine route.** `agent.kas_api_key_sign_in` only changes how Kiro Crew's own engine signs in, and the engine is the route only with `agent.kas_bundle` on (or when Kiro Crew has its own sign-in, which this host never has). With kiro-cli installed and `KIRO_API_KEY` set, Kiro Crew would otherwise use kiro-cli. The bootstrap therefore sets both, as ADR `s1yvq01m` intends, and a crew can still pick kiro-cli as a bot's backend. The installer puts the engine under the data home, so it runs after the mount.
- **The kiro-cli build.** The musl zip, as upstream's template uses. For 3.8.2 the glibc build also starts on Amazon Linux 2023's glibc 2.34, so upstream's remark that the glibc build needs 2.39 holds for 2.37.1 but not for this release; the musl build stays because it does not depend on the system's glibc at all. Its installer takes no `--no-confirm` in 3.8.2, so the bootstrap tries it plain first and with the flag second, and checks the binary.
- **The port** is set in the unit with `KIROCREW_PORT=5476`, as upstream does.
- **Packages the installers need.** `openssl` for the signed manifest, `libstdc++` for the engine's Node, `unzip` for kiro-cli, `util-linux` for `runuser`, and `iptables-nft` for the metadata rule; they are in the base packages beside `aws-cfn-bootstrap` and `amazon-cloudwatch-agent`.
- **User data.** The script is gzipped and base64-encoded in the user data (about 8 KB of 16 KB), with the gzip header's time and operating system bytes fixed, so two synths give identical user data. The env file also carries `CONSTRUCT_PATH`, the value of the `KiroCrewHost` tag, for the snapshot's tags.
- **The gateway's output** goes to `/var/log/kirocrew-gateway.log` through the unit (`StandardOutput=append:`), rotated by logrotate with `copytruncate`, because the CloudWatch agent reads files, not the journal.

### Coming up, and proving it

The bootstrap is a systemd one-shot written by the user data, so a reboot during setup (Amazon Linux's SELinux relabel reboot, or a patch baseline, both seen by upstream) resumes it. It logs to `/var/log/crew-bootstrap.log`, and the CloudWatch agent ships that log and the gateway's journal to the construct's log group.

Success is two conditions, polled for up to `bootstrapTimeout` (default 30 minutes, at most 60, for the first install's memory-model download): the gateway answers on its loopback port, and its tunnel status reports the relay lease connected. Then the bootstrap runs `cfn-signal` for the group. Connected is what the running gateway's tunnel status endpoint on loopback, `/api/tunnel/status`, reports, read with a token from `kirocrew token` (ADR `ft52qpx1`). `kirocrew remote-control status` would not do: it reads only the stored sign-in and reports "on" while a lease is refused. The console's **Healthy / Connected** view has no API.

A resource signal carries no reason: `SignalResource` takes only the status and a unique id. Upstream's template gets its reason into the stack events by signalling a WaitCondition instead, which works for a single instance created once but not for a group updated many times. So on failure the bootstrap writes the last error line and the tail of its log to an SSM parameter, `/<stack>/<construct id>/bootstrap-status`, and to its own stream in the log group, `<instance id>/failure`, before it signals failure (CH-5, CH-41). The stack exposes the parameter's name as an output, so the reason is one `aws ssm get-parameter` away once the instance is gone, but the parameter belongs to the stack: when a first create rolls back, CloudFormation deletes it. The log group is retained (CH-41), so the reason survives every failure. The failure stream is written with the AWS CLI alone, not the CloudWatch agent, so it holds the reason from the first step on; the `bootstrap` stream holds it too, but only once the agent has started. When the instance id cannot be read from the metadata service, the stream is named from the host name and the boot id, and the event says so.

| Failure | Where the reason is afterwards |
| --- | --- |
| A first create (rolled back) | The log group's `<instance id>/failure` stream, and its `bootstrap` stream once the agent has started. The parameter is gone with the stack. |
| An update | The same streams, and the parameter, which the rollback does not touch. |

After the signal, a systemd timer checks the tunnel status every minute and publishes `Connected` (1 or 0) to CloudWatch under the namespace `KiroCrewHost` with the construct's id as a dimension. The construct creates an alarm on it (0 or missing for 5 minutes) beside the alarm on the group having no instance in service. That needs `cloudwatch:PutMetricData`, limited to that namespace with the `cloudwatch:namespace` condition key.

### Network

The instance needs outbound HTTPS to the Kiro relay and management endpoints for the profile Region (`host.<region>.relay.kiro.dev`, `management.<region>.kiro.dev`), the Kiro Crew CDN, the installer's Python and dependency sources, Session Manager, Secrets Manager and CloudWatch Logs. The security group has no inbound rules and allows all outbound traffic, because the installer's sources are not a fixed list of names. The consumer's subnet must route outbound traffic, through a NAT gateway or a public IP; `associatePublicIpAddress` is a property, off by default.

### The API

A sketch, not the final signatures:

```ts
new SharedKiroCrewHost(this, "Crew", {
  vpc,
  vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, availabilityZones: ["eu-north-1a"] },
  apiKeySecret: secretsmanager.Secret.fromSecretNameV2(this, "Key", "kiro-crew/api-key"),
  kiroRegion: KiroRegion.EU_CENTRAL_1,
  kiroCrewVersion: "0.14.2",
  kiroCliVersion: "3.8.2",
  kiroCliSha256: "<the zip's SHA-256 for the instance's architecture>",
  // optional: instanceType, architecture, machineImageId, dataVolumeSize, dataVolumeSnapshotId,
  // extraPackages, permissionsBoundary, snapshotRetention, logRetention, bootstrapTimeout,
  // installerSha256, associatePublicIpAddress
});
```

`permissionsBoundary` is optional. Without it, the construct creates a managed policy that allows exactly what the role needs and uses it as the boundary, so a later inline policy added by hand cannot widen the role. Upstream requires a boundary created outside the template, because its launcher credentials are the threat; in a reviewed CDK pipeline, an organization that wants that separation passes its own.

The construct exposes the group, the role, the data volume, the log group, the bootstrap-status parameter, the two alarms and the Session Manager command as properties and stack outputs. The `Connected` alarm is not a CloudFormation rollback trigger: CloudFormation watches a trigger's alarms during the update as well as after it, and the alarm goes off while the old instance is gone and the new one installs, so every upgrade would roll back (my-shared-kiro-crew's ADR `g3dkgf04`). A consumer's pipeline waits for a `Connected` datapoint of 1 after the deploy instead.

## Requirements

| Id | Requirement |
| --- | --- |
| CH-1 | The construct MUST create an Auto Scaling group with minimum, maximum and desired capacity of 1 in exactly one Availability Zone. |
| CH-2 | The group MUST use a rolling update with zero instances kept in service, a batch size of 1, and `HealthCheck`, `ReplaceUnhealthy`, `AZRebalance`, `AlarmNotification` and `ScheduledActions` suspended. |
| CH-3 | The group's creation and update MUST wait for one success signal, with a timeout set by `bootstrapTimeout`. |
| CH-34 | The construct MUST refuse a `bootstrapTimeout` above 60 minutes. |
| CH-35 | The bootstrap MUST install kiro-cli at `kiroCliVersion` and refuse a download whose SHA-256 differs from the pinned one. |
| CH-36 | The group MUST have a termination lifecycle hook with a heartbeat timeout of 15 minutes. |
| CH-37 | A terminating instance MUST complete its lifecycle hook as soon as no session is running. |
| CH-38 | The bootstrap MUST install mise for the `crew` user. |
| CH-39 | The bootstrap MUST install each `extraPackages` name with dnf and skip, with a warning, a name dnf cannot find. |
| CH-40 | The repository's CI MUST start release N on a data home written by release N+1 for each supported release pair. |
| CH-4 | The bootstrap MUST signal success only after the gateway answers on its loopback port and the relay lease is connected. |
| CH-5 | A failed bootstrap MUST write the last error line and the tail of its log to the bootstrap-status parameter before it signals failure. |
| CH-41 | A failed bootstrap MUST write its failure reason to its own stream in the construct's log group before it signals failure, and the log group MUST be retained when the stack is deleted or its create rolls back. |
| CH-6 | The construct MUST create the data volume encrypted, in the group's Availability Zone, retained when the stack is deleted. |
| CH-7 | The instance MUST attach the data volume itself and mount it at the `crew` user's `~/.kiro/crew`. |
| CH-27 | The bootstrap MUST create a filesystem on the data volume only when the volume has none. |
| CH-8 | The instance role's EC2 permissions MUST be exactly those in the table under "State: the data volume and its handover". |
| CH-9 | A boot whose Kiro Crew version differs from the version recorded in the volume's version file MUST snapshot the volume before mounting it. |
| CH-10 | The construct MUST create a Data Lifecycle Manager policy that snapshots the data volume daily and keeps `snapshotRetention` snapshots. |
| CH-28 | The host MUST run `kirocrew snapshot --purpose backup` daily, keeping 7 bundles. |
| CH-29 | `dataVolumeSnapshotId` MUST create the data volume from that snapshot. |
| CH-11 | The bootstrap MUST install exactly `kiroCrewVersion` with Kiro Crew's channel installer. |
| CH-12 | When `installerSha256` is set, the bootstrap MUST refuse an installer whose SHA-256 differs. |
| CH-13 | The bootstrap MUST write the Crew API key to a file only the `crew` user can read and name it in `tunnel.relay_lease_credential` with token type `API_KEY`. |
| CH-14 | The bootstrap MUST write the key to the data home's `.env` as `KIRO_API_KEY` and set `agent.kas_api_key_sign_in` to true. |
| CH-15 | The bootstrap MUST set `tunnel.relay_lease_region` to `kiroRegion`. |
| CH-16 | The bootstrap MUST fail with a message naming the console step when the secret is empty or the relay refuses the lease. |
| CH-17 | The instance role MUST be able to read only the given secret in Secrets Manager. |
| CH-18 | The instance role MUST carry a permissions boundary, the given one or one the construct creates. |
| CH-19 | The security group MUST have no inbound rules. |
| CH-20 | The instance MUST require IMDSv2 with a hop limit of 1. |
| CH-30 | The host MUST refuse the `crew` user's connections to the instance metadata service. |
| CH-21 | The gateway MUST run as a user without sudo. |
| CH-31 | The gateway's service MUST stop before the data volume is unmounted at shutdown. |
| CH-22 | The construct MUST ship the bootstrap log and the gateway's journal to its log group. |
| CH-23 | The construct SHOULD provide an SSM document that rewrites the key files from the secret and restarts the gateway. |
| CH-24 | The construct SHOULD expose the Session Manager command for the instance as a stack output. |
| CH-25 | Two synths of the same app MUST produce the same image id unless the consumer changes `machineImageId` or resets the cached lookup. |
| CH-26 | The construct's public API MUST compile with jsii. |
| CH-32 | The host MUST publish the `Connected` metric every minute after it has signalled success. |
| CH-33 | The construct MUST create alarms on `Connected` being 0 or missing for 5 minutes and on the group having no instance in service, and expose both as properties. |

## Worked examples

### EX-1: first deploy

Given an empty secret, a deploy fails: the bootstrap reads the secret, finds no value, writes `the Crew API key secret kiro-crew/api-key is empty: create a key on the crew's Other hosts tab in AWS Console → Kiro → Shared Crew and put it in the secret` to the bootstrap-status parameter and to its `<instance id>/failure` stream in the log group, and signals failure. The stack rolls back and deletes the parameter with it. The log group and the new, empty data volume are retained.

**Expected result:** `CREATE_FAILED` on the Auto Scaling group for a failed signal, the message in the log group's `<instance id>/failure` stream (and in its `bootstrap` stream, once the agent has started), no bootstrap-status parameter, and one empty, tagged volume left in the account. The README says to delete that volume before deploying again, because the next create makes a new one.

With the key in the secret, `kiroRegion: EU_CENTRAL_1` and `kiroCrewVersion: "0.16.0"`: the instance attaches and formats the new volume, records `0.16.0` on it, installs 0.16.0, writes `tunnel.relay_lease_region = eu-central-1`, starts the service, sees the lease connected and signals. The stack completes; the console shows the crew **Healthy** and **Connected** with a heartbeat each minute, and a teammate added on the Users tab finds it in the desktop app's crew switcher.

**Expected result:** `CREATE_COMPLETE`, the volume tagged with version `0.16.0`, and the crew **Healthy** and **Connected** in the console.

### EX-2: upgrade

The deployment changes `kiroCrewVersion` to `"0.17.0"`. The rolling update terminates the 0.16.0 instance; the gateway stops and the console shows the crew disconnected. The new instance attaches the volume, sees `0.16.0` recorded, creates a snapshot tagged `from=0.16.0 to=0.17.0`, mounts the volume, installs 0.17.0 and signals within minutes. Memories, skills, schedules and past sessions are as they were; sessions that were running when the old instance terminated were cut off.

**Expected result:** `UPDATE_COMPLETE`, one new snapshot tagged `from=0.16.0 to=0.17.0`, the volume tagged `0.17.0`, and the same memories and skills listed in the crew as before.

### EX-3: failed upgrade

0.17.0 starts but its lease is refused (say, a relay that refuses the version). The bootstrap writes the refusal to the bootstrap-status parameter and the log group's `<instance id>/failure` stream, and signals failure. CloudFormation rolls back with the previous update policy: the 0.17.0 instance terminates, a 0.16.0 instance attaches the volume, reads `0.17.0` in the version file, snapshots again, starts and signals.

**Expected result:** `UPDATE_ROLLBACK_COMPLETE`, the refusal in the bootstrap-status parameter and in the 0.17.0 instance's failure stream, 0.16.0 running on the volume, and two pre-upgrade snapshots (`from=0.16.0 to=0.17.0` and `from=0.17.0 to=0.16.0`).

### EX-4: restore after a migration an older release can't read

As EX-3, but 0.17.0 had migrated the data home before its lease was refused, and 0.16.0 cannot read it. The 0.16.0 boot fails too, so the rollback cannot complete: the stack ends in `UPDATE_ROLLBACK_FAILED`. The owner runs `aws cloudformation continue-update-rollback --resources-to-skip <the group's logical id>`, which leaves the stack `UPDATE_ROLLBACK_COMPLETE` with a group that has no healthy instance. The owner then deploys with `kiroCrewVersion: "0.16.0"` (unchanged) and `dataVolumeSnapshotId` set to the `from=0.16.0 to=0.17.0` snapshot. The construct creates a new volume from it, retains the migrated one, and the rolling update boots 0.16.0 on the restored copy.

**Expected result:** `UPDATE_COMPLETE`, the crew **Connected** on 0.16.0 with its state as it was before the upgrade, and the migrated volume detached and kept for the owner to delete or inspect. Anything the crew did on 0.17.0 is lost.

## Alternatives considered

**Do nothing.** Follow the guide by hand, or start from `kirocrew cloud launch`. The steps are few, but nothing is versioned or reviewed, an upgrade is remembered commands in a Session Manager shell, and the launcher is interactive and built for personal crews.

**Build on `@raindancers/raindancers-crew`.** It exists and is open source. Making it host a shared crew would mean replacing its install (a source build and an unpinned kiro-cli), its identity model (a person's kiro-cli sign-in), its state model (a single instance with backup to S3) and its packaging (no jsii targets). That is most of the construct, under someone else's release cadence; it has not been released since 5 October. We would rather credit it and contribute back what applies.

**Include upstream's CloudFormation template** with `CfnInclude`. It tracks upstream's hardening for free, but it is built for the launcher: it expects a boundary and a source bucket the launcher creates, builds from source, and has no shared crew settings. Adding those means forking the template, and every upstream change becomes a merge.

**One instance with an `AWS::EC2::VolumeAttachment`.** The simplest shape, and what upstream and raindancers-crew use, since they keep state on the root volume or in S3. With a separate data volume it cannot upgrade: the replacement's attachment fails while the old instance holds the volume. Rejected for the deadlock.

**An `AutoScalingInstanceRefresh` update policy**, which CloudFormation has supported since July 2026. An instance refresh can keep health checks and rebalancing running during the update, and it rolls back on its own. It judges the new instance by its Auto Scaling health and warm-up, not by a signal from the bootstrap, so a crew whose lease is refused would count as healthy. Rejected until a lifecycle hook or health check can carry "connected"; the rolling update's signal does that today.

**State on the root volume, backed up to S3,** as raindancers-crew does with `kirocrew snapshot --purpose backup`. No handover is needed, but a replaced instance starts empty and restores from the last backup, so everything since that backup is lost on every upgrade, and the restore runs on every boot.

**ECS on Fargate with EFS.** No instance to patch, but the crew's inner sandbox does not run in a restricted container, leaving the container as the agent's only boundary, and SQLite on NFS invites locking trouble.

## Cross-cutting concerns

**Security.** The agent runs shell commands on the host as `crew`, so anything `crew` can read, an agent can be talked into printing. That includes the Crew API key: Kiro Crew's remote crew doc says anyone who can chat on the crew can read it when it runs the chats. It would also include the instance role's credentials, because IMDSv2's hop limit stops containers, not processes on the host; so a firewall rule refuses the `crew` user's connections to the metadata service (CH-30), and only the bootstrap and the timers, running as root, use the role. The role is still kept to what the host needs, under a boundary, in case that rule is ever bypassed. The key is treated as readable by every crew member: rotating it (CH-23) is the response to a teammate leaving. `crew` has no sudo, so an agent cannot become root. Kiro Crew's own guardrails (OS sandbox, default-deny command control, credential masking, a signed audit log) still apply on top.

**Privacy.** The data volume and its snapshots hold every conversation, memory and file the crew has seen, encrypted with the account's EBS key or a key the consumer passes. Anyone allowed `ssm:StartSession` on the instance can read all of it as root; the README says so, and the owner's Session Manager access is the crew's administrative boundary.

**Observability.** The bootstrap log and the gateway's journal in CloudWatch Logs; the Auto Scaling group's instance health; the Kiro console's heartbeat. A CloudWatch alarm on the group having no in-service instance is created, with an optional SNS topic. Kiro Crew's own OpenTelemetry integration is not configured by the construct.

**Agents working on this repository.** The construct is built by coding agents from issues; they have no AWS write access and never deploy. Unit tests assert the synthesized template (CH-1 to CH-22 are each testable there or in the bootstrap script's own tests); deploying belongs to the consumer.

**Cost.** One always-on instance, a gp3 volume, its snapshots, and the crew's seat from the Kiro credit pool.

## Open questions

| Id | Question | Recommendation | Decides |
| --- | --- | --- | --- |
| Q-1 | Decided (ADR `7s759rfq`): the crew, its key and its users are created in the Kiro console; the key comes in as a secret. | | |
| Q-2 | Decided (ADR `s1yvq01m`): kiro-cli is installed beside Kiro Crew's own engine, signed in with the same key. | | |
| Q-3 | Decided (ADR `e7qwdhah`): `installerSha256` is optional. | | |
| Q-4 | Can a release read a data home, or restore a `kirocrew snapshot` bundle, that a newer release wrote? How to find out is decided (ADR `6979eqgp`: a downgrade test in CI, CH-40, and an issue upstream); the answer comes from the test. | Refuse a release pair the test fails | Niko |
| Q-5 | Decided (ADR `ft52qpx1`): the gateway's tunnel status endpoint. | | |
| Q-6 | Decided (ADR `mbb7c654`): an SSM document rotates the key (CH-23). | | |
| Q-7 | Decided (ADR `ppgt3qkj`): npm only, with trusted publishing. | | |
| Q-8 | Decided (ADR `54v6fcbx`): the default `~/.kiro/crew`. | | |
| Q-9 | Withdrawn: Kiro Crew has a native backup, `kirocrew snapshot`. The design runs it daily and keeps the EBS snapshots for whole-volume restores. | | |
| Q-10 | Decided (ADR `mfajprbk`): no sudo; agents get tools through mise and `extraPackages`. | | |
