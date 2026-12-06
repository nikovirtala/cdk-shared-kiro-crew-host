# Design document: Shared Kiro Crew host on one EC2 instance

## Context and scope

[Kiro Crew](https://kiro.dev/crew/) is an open-source agent workspace: a gateway that runs agent sessions, memory, skills and scheduled jobs on a machine you choose. Kiro Crew 0.14.0, released on 30 November 2026, added **shared crews**: one crew a whole team works in, with its own identity, a health view in the AWS Console, remote access from the Kiro Crew desktop app through the Kiro relay, and per-person attribution. An administrator creates the crew and its Crew API key in **AWS Console → Kiro → Shared Crew**; the owner of the host connects it with the key; teammates sign in with their own Kiro logins and find the crew in the app's crew switcher.

Hosting one is a manual procedure today. The [shared crew guide](https://kiro.dev/docs/crew/shared-crews/) asks for a machine used only by the crew, suggests an Amazon Linux 2023 EC2 instance with 4 vCPUs and 16 GB reached through Session Manager, and then has the owner install Kiro Crew, write the key into two files, set the relay lease settings, turn on remote control and restart. Nothing of that is versioned, reviewed or repeatable.

This project builds **`cdk-shared-kiro-crew-host`**, a published AWS CDK construct library whose construct `SharedKiroCrewHost` turns that procedure into one `cdk deploy`: an instance that installs a pinned Kiro Crew release, connects to its shared crew with the key from Secrets Manager, keeps the crew's state on its own volume, and fails the deployment when the crew does not come up. The first user is the deployment in [nikovirtala/my-shared-kiro-crew](https://github.com/nikovirtala/my-shared-kiro-crew).

### Prior art

- **`kirocrew cloud launch`**, Kiro Crew's own launcher ([Running 24/7](https://kiro.dev/docs/crew/running-24-7/)). An interactive wizard that deploys the CloudFormation template `src/kiro_crew/cloud/templates/kirocrew-ec2.yaml` from the [Kiro Crew repository](https://github.com/kirodotdev/KiroCrew) for a **personal** crew. The template is the best reference for the instance itself: no inbound ports, IMDSv2 with a hop limit of 1, an encrypted root volume, an instance role capped by a pre-created permissions boundary, a bootstrap that survives a patch reboot, a WaitCondition that rolls the stack back with the tail of the setup log, and the dashboard taken from a signed release wheel rather than built on the box.
- **[`@raindancers/raindancers-crew`](https://github.com/raindancers/raindancers-crew)**, the only CDK construct for Kiro Crew we found (npm, Apache-2.0). A port of the template above, plus Fargate, backup-to-S3 and webhook constructs. At 0.0.8, last released on 5 October 2026: it predates shared crews, builds Kiro Crew from a git clone on the instance, downloads the `latest` kiro-cli without a pinned version or checksum, publishes no jsii targets, and leaves kiro-cli's sign-in to a person.
- **[4regab/kirocrew-ec2](https://github.com/4regab/kirocrew-ec2)**, described in [My Always-On Agent](https://builder.aws.com/content/3GxUnzSWeg764Sa8Kf6P3mIiyk2/my-always-on-agent-running-kiro-crew-247-on-cheap-ec2): a Spot Auto Scaling group of one instance whose state lives on a persistent encrypted EBS volume that a replacement instance takes over. The volume handover is the idea this design builds on.
- **[Command your Cloud-Hosted Agent Fleet with Kiro Crew](https://builder.aws.com/content/3LhjiMBKhQuUnt63Hl2HhJ21Zuv/command-your-cloud-hosted-agent-fleet-with-kiro-crew)**: the same EC2 and Session Manager procedure done by hand for a remote (non-shared) crew.

### Sources

- Kiro Crew docs: [Shared Kiro Crew](https://kiro.dev/docs/crew/shared-crews/), [Multi-instance](https://kiro.dev/docs/crew/features/multi-instance/), [Running 24/7](https://kiro.dev/docs/crew/running-24-7/), [0.14 changelog](https://kiro.dev/changelog/crew/0-14/), [Shared Kiro Crew blog](https://kiro.dev/blog/crew-for-teams/)
- Kiro Crew repository, read at commit `425834ce` (version 0.16.0): `src/kiro_crew/docs/remote-crew.md` ("Hosting this Crew on the relay", "Behind a firewall or proxy"), `src/kiro_crew/docs/secrets-vault.md`, `src/kiro_crew/config/integration_sections.py` (`tunnel.relay_lease_credential`), `src/kiro_crew/config/sections_agent.py` (`agent.kas_api_key_sign_in`), `cli.sh`, `src/kiro_crew/cloud/templates/kirocrew-ec2.yaml`, `src/kiro_crew/cloud/sizes.py`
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

At boot the instance attaches the data volume to itself and mounts it at the crew's default data home, `~/.kiro/crew` of a dedicated `crew` user that has no sudo. It installs the pinned release with Kiro Crew's own installer (`cli.sh --version <version>`), which verifies a signed manifest and the wheel's SHA-256. It reads the key from Secrets Manager and writes it twice, as the guide prescribes: to a file named by `tunnel.relay_lease_credential`, so the crew leases its place on the relay, and to the data home's `.env` as `KIRO_API_KEY` with `agent.kas_api_key_sign_in` on, so the crew's own engine runs its chats with it. It installs the gateway as a systemd service, waits until the gateway serves and the relay lease is connected, and then signals CloudFormation. No signal within the timeout fails the deployment.

Every change to the instance's launch configuration, a version bump included, is a **rolling update with no instance kept in service**: the group terminates the old instance, which releases the data volume, and launches the new one, which attaches it. A new version first snapshots the volume, so a version that migrates the data home and then fails can be rolled back to a known copy.

The weakest part is that last path. A failed upgrade rolls back by booting the previous version on a data home the new version may already have migrated, and we have found no statement from Kiro Crew about whether its data home is readable by an older release (Q-4). The pre-upgrade snapshot bounds the damage, but restoring it is a manual step. A second weakness is that "Connected" is read from the gateway's local tunnel status, not from the console's health view, which has no API (Q-5).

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

The construct makes the first three visible rather than hiding them: its README lists them, and the bootstrap fails with a message naming the missing step when the secret is empty or the lease is refused.

### Regions

Two Regions are in play and they are independent. The **Kiro profile Region** (US East (N. Virginia) or Europe (Frankfurt)) is where the crew is created and where its relay lease is taken; the key names no Region, so a crew outside `us-east-1` must set `tunnel.relay_lease_region`, or its lease goes to `us-east-1` and is refused. The **host Region** is wherever the stack is deployed. The construct takes `kiroRegion` as an enum of the Regions the crew docs list for `tunnel.relay_lease_region` (`us-east-1`, `eu-central-1`, `eu-west-1`) and always writes it, so the lease Region is explicit even when it is the default. The console's commands also set `tunnel.relay_lease_url` to `https://management.<region>.kiro.dev/`; in 0.16.0 an empty URL is derived from the lease Region, so the construct leaves it unset.

### The instance and its user

| Property | Default | Trade-off |
| --- | --- | --- |
| Image | Latest Amazon Linux 2023 from the public SSM parameter, for the architecture | A new image only reaches the crew on the next launch-template change; pinning an AMI is a property |
| Architecture, type | `arm64`, `m7g.xlarge` (4 vCPU, 16 GiB) | The guide's starting size, non-burstable; upstream's light tier is `t4g.xlarge` with the same memory |
| Root volume | 30 GiB gp3, encrypted | The OS and the installed release only; state lives on the data volume |
| Metadata | IMDSv2 required, hop limit 1 | As upstream; the hop limit stops containers, not processes on the host (see Cross-cutting concerns) |
| OS user | `crew`, no sudo, no login shell for people | The agent runs shell commands as this user; on Amazon Linux `ec2-user` has passwordless sudo |

Session limits scale with the machine's cores and memory, so a bigger instance type is the way to run more sessions at once.

### Installing a pinned release

The bootstrap runs Kiro Crew's channel installer with `--version <kiroCrewVersion>` as the `crew` user. The installer verifies the channel manifest's RSA-SHA256 signature against a key pinned in the script and the wheel's SHA-256 against the signed digest, installs from prebuilt wheels only, and provisions its own Python with a SHA-256-pinned `uv`. That makes three choices for us:

- **A release wheel, not a source build.** Upstream's template and raindancers-crew clone the repository and build the dashboard on the instance, which takes five to six minutes and needs Node.js on the host. The release wheel carries the built dashboard.
- **The installer script itself** comes from `https://download.crew.kiro.dev/cli.sh` over TLS. Its contents are not pinned, but everything it installs is verified against keys and digests inside it. A property can pin its SHA-256 (Q-3).
- **No kiro-cli.** With `agent.kas_api_key_sign_in`, chats run on Kiro Crew's own engine signed in with the Crew API key. Installing kiro-cli as well would add a second agent backend with its own sign-in to keep working (Q-2).

The installer leaves the release in `~/.kiro/crew-venv` on the root volume, outside the data home, so a new instance always starts from a clean install of exactly one version.

### Secrets

The consumer passes `apiKeySecret: secretsmanager.ISecret`. The construct grants the instance role `secretsmanager:GetSecretValue` on that secret (and `kms:Decrypt` on its key, when it has a customer managed one) and nothing else in Secrets Manager. At boot, the key is written to `/var/lib/crew/lease-key` (mode 0400, owned by `crew`) for `tunnel.relay_lease_credential` with `tunnel.relay_lease_token_type = API_KEY`, and to `~/.kiro/crew/.env` as `KIRO_API_KEY`. A file path rather than a `secret://` reference, because the vault has no non-interactive way to add a value; the file is the documented alternative.

Rotating the key is: create a new key in the console, update the secret, run the construct's SSM document `<name>-refresh-key` (which rewrites both files and restarts the gateway), then delete the old key in the console (Q-6).

### State: the data volume and its handover

The data home holds the crew's config, `.env`, secrets vault, memory database with its downloaded memory-search model (about 610 MB), skills, schedules and sessions. It lives on a gp3 volume (default 50 GiB, encrypted, `RemovalPolicy.RETAIN`) created in the subnet's Availability Zone and tagged with the construct's id. It is mounted at the default data home path, so no `KIROCREW_HOME` override is needed.

The volume is attached by the instance, not by CloudFormation. An `AWS::EC2::VolumeAttachment` cannot move a volume during a replacement: CloudFormation creates the new instance and its attachment first and deletes the old ones only after the new instance has succeeded, so the new attachment would fail on a volume still in use. Instead:

1. The launch template's user data waits until the volume is `available`, attaches it to its own instance id, and waits for the device.
2. The Auto Scaling group has `MinSize = MaxSize = DesiredCapacity = 1` and an `AutoScalingRollingUpdate` policy with `MinInstancesInService = 0` and `MaxBatchSize = 1`, so an update terminates the old instance (releasing the volume) before it launches the new one. `MaxSize = 1` also keeps the update from launching an extra instance first.
3. The group's creation and update wait for one resource signal, sent by the bootstrap when the crew is up (below).

```text
deploy (version 0.16.0 → 0.17.0)
  ASG rolling update ── terminate old instance ── volume becomes available
                    └─ launch new instance
                         attach volume ─ snapshot "pre-0.17.0" ─ mount ─ install 0.17.0
                         write key files ─ start service ─ wait: serving + lease connected
                         cfn-signal SUCCESS ───────────────▶ update complete
                         (no signal in time) ──────────────▶ rollback: launch 0.16.0, attach, start
```

The role may call `ec2:AttachVolume` and `ec2:CreateSnapshot` only on that one volume (by ARN) and only for instances that carry the construct's tag. A new instance whose version differs from the one recorded on the volume snapshots it before mounting, tagged with both versions. Data Lifecycle Manager takes a daily snapshot and keeps 14 (both properties). These snapshots are crash-consistent: the gateway is not paused. Kiro Crew's own backup, if it has one suited to this, is Q-9.

The group also replaces an instance that fails its EC2 status checks, in the same Availability Zone, because the volume can only follow there.

### Coming up, and proving it

The bootstrap is a systemd one-shot written by the user data, so a reboot during setup (Amazon Linux's SELinux relabel reboot, or a patch baseline, both seen by upstream) resumes it. It logs to `/var/log/crew-bootstrap.log`, and the CloudWatch agent ships that log and the gateway's journal to the construct's log group.

Success is two conditions, polled for up to `bootstrapTimeout` (default 30 minutes, for the first install's memory-model download): the gateway answers on its loopback port, and its tunnel status reports the relay lease connected. Then the bootstrap runs `cfn-signal` for the group. On failure it signals failure with the last error line and the tail of its log in the reason, as upstream does, so the cause is in the stack events after the instance is gone. Which local status to read is Q-5; the console's **Healthy / Connected** view has no API.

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
  kiroCrewVersion: "0.16.0",
  // optional: instanceType, architecture, dataVolumeSize, permissionsBoundary,
  // snapshotRetention, logRetention, bootstrapTimeout, installerSha256, associatePublicIpAddress
});
```

`permissionsBoundary` is optional. Without it, the construct creates a managed policy that allows exactly what the role needs and uses it as the boundary, so a later inline policy added by hand cannot widen the role. Upstream requires a boundary created outside the template, because its launcher credentials are the threat; in a reviewed CDK pipeline, an organization that wants that separation passes its own.

The construct exposes the group, the instance role, the data volume, the log group, and the command that opens a Session Manager shell as the owner (`aws ssm start-session --target <id>`), as properties and stack outputs.

## Requirements

| Id | Requirement |
| --- | --- |
| CH-1 | The construct MUST create an Auto Scaling group with minimum, maximum and desired capacity of 1 in exactly one Availability Zone. |
| CH-2 | The group MUST use a rolling update with zero instances kept in service and a batch size of 1. |
| CH-3 | The group's creation and update MUST wait for one success signal, with a timeout set by `bootstrapTimeout`. |
| CH-4 | The bootstrap MUST signal success only after the gateway answers on its loopback port and the relay lease is connected. |
| CH-5 | A failed bootstrap MUST signal failure with a reason that holds the last error line of its log. |
| CH-6 | The construct MUST create the data volume encrypted, in the group's Availability Zone, retained when the stack is deleted. |
| CH-7 | The instance MUST attach the data volume itself and mount it at the `crew` user's `~/.kiro/crew`. |
| CH-8 | The instance role MUST be allowed to attach the data volume and snapshot it only for that volume's ARN. |
| CH-9 | A boot whose Kiro Crew version differs from the version recorded on the data volume MUST snapshot the volume before mounting it. |
| CH-10 | The construct MUST create a Data Lifecycle Manager policy that snapshots the data volume daily and keeps `snapshotRetention` snapshots. |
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
| CH-21 | The gateway MUST run as a user without sudo. |
| CH-22 | The construct MUST ship the bootstrap log and the gateway's journal to its log group. |
| CH-23 | The construct SHOULD provide an SSM document that rewrites the key files from the secret and restarts the gateway. |
| CH-24 | The construct SHOULD expose the Session Manager command for the instance as a stack output. |
| CH-25 | The construct MAY pin the image with an AMI id property. |
| CH-26 | The construct's public API MUST compile with jsii. |

## Worked examples

### EX-1: first deploy

Given an empty secret, a deploy fails: the bootstrap reads the secret, finds no value, and signals failure with `the Crew API key secret kiro-crew/api-key is empty: create a key on the crew's Other hosts tab in AWS Console → Kiro → Shared Crew and put it in the secret`. The stack rolls back; the data volume is retained.

**Expected result:** `CREATE_FAILED` on the Auto Scaling group with that message as the status reason.

With the key in the secret, `kiroRegion: EU_CENTRAL_1` and `kiroCrewVersion: "0.16.0"`: the instance attaches and formats the new volume, records `0.16.0` on it, installs 0.16.0, writes `tunnel.relay_lease_region = eu-central-1`, starts the service, sees the lease connected and signals. The stack completes; the console shows the crew **Healthy** and **Connected** with a heartbeat each minute, and a teammate added on the Users tab finds it in the desktop app's crew switcher.

**Expected result:** `CREATE_COMPLETE`, the volume tagged with version `0.16.0`, and the crew **Healthy** and **Connected** in the console.

### EX-2: upgrade

The deployment changes `kiroCrewVersion` to `"0.17.0"`. The rolling update terminates the 0.16.0 instance; the gateway stops and the console shows the crew disconnected. The new instance attaches the volume, sees `0.16.0` recorded, creates a snapshot tagged `from=0.16.0 to=0.17.0`, mounts the volume, installs 0.17.0 and signals within minutes. Memories, skills, schedules and past sessions are as they were; sessions that were running when the old instance terminated were cut off.

**Expected result:** `UPDATE_COMPLETE`, one new snapshot tagged `from=0.16.0 to=0.17.0`, the volume tagged `0.17.0`, and the same memories and skills listed in the crew as before.

### EX-3: failed upgrade

0.17.0 starts but its lease is refused (say, a relay that refuses the version). No success signal arrives within `bootstrapTimeout`; the bootstrap signals failure first if it can name the refusal. CloudFormation rolls the group back to the previous launch template version: the 0.17.0 instance terminates, a 0.16.0 instance attaches the volume, sees `0.17.0` recorded, snapshots again and starts. The stack ends in `UPDATE_ROLLBACK_COMPLETE`. If 0.17.0 had migrated the data home in a way 0.16.0 cannot read, the 0.16.0 boot also fails, and the owner restores the `from=0.16.0 to=0.17.0` snapshot (Q-4).

**Expected result:** `UPDATE_ROLLBACK_COMPLETE` with the refusal as the failed signal's reason, 0.16.0 running on the volume, and two pre-upgrade snapshots.

## Alternatives considered

**Do nothing.** Follow the guide by hand on an instance, or start from `kirocrew cloud launch`. The guide's steps are few, but they are not versioned or reviewed, an upgrade is an SSH-less session of remembered commands, and the launcher is interactive and built for personal crews. A team that depends on its crew needs it rebuilt from code.

**Build on `@raindancers/raindancers-crew`.** It exists and is open source. Making it host a shared crew would mean replacing its install (a source build and an unpinned kiro-cli), its identity model (a person's kiro-cli sign-in), its state model (a single instance with backup to S3) and its packaging (no jsii targets). That is most of the construct, under someone else's release cadence; it has not been released since 5 October. We would rather credit it and contribute back what applies.

**Include upstream's CloudFormation template** with `CfnInclude`. It tracks upstream's hardening for free, but it is built for the launcher: it expects a boundary and a source bucket the launcher creates, builds from source, and has no shared crew settings. Adding those means forking the template, and every upstream change becomes a merge.

**One instance with an `AWS::EC2::VolumeAttachment`.** The simplest shape, and what upstream and raindancers-crew use, since they keep state on the root volume or in S3. With a separate data volume it cannot upgrade: the replacement's attachment fails while the old instance holds the volume. Rejected for the deadlock.

**State on the root volume, backed up to S3,** as raindancers-crew does. No handover is needed, but a replaced instance starts empty and restores from the last backup, so everything since that backup is lost on every upgrade, and the restore runs on every boot.

**ECS on Fargate with EFS.** No instance to patch, but the crew's inner sandbox does not run in a restricted container, which leaves the container as the only boundary for an agent that runs commands, and SQLite on NFS invites locking trouble.

## Cross-cutting concerns

**Security.** The agent runs shell commands on the host as `crew`, so anything `crew` can read, an agent can be talked into printing. That includes the Crew API key: Kiro Crew's remote crew doc says anyone who can chat on the crew can read it when it runs the chats. It also includes the instance role's credentials, because IMDSv2's hop limit stops containers, not processes on the host. So the role is kept to what the host needs (Session Manager, reading its own secret, attaching and snapshotting its own volume, writing its own logs) under a boundary, and the key is treated as readable by every crew member: rotating it (CH-23) is the response to a teammate leaving. `crew` has no sudo, so an agent cannot become root. Kiro Crew's own guardrails (OS sandbox, default-deny command control, credential masking, a signed audit log) still apply on top.

**Privacy.** The data volume and its snapshots hold every conversation, memory and file the crew has seen, encrypted with the account's EBS key or a key the consumer passes. Anyone allowed `ssm:StartSession` on the instance can read all of it as root; the README says so, and the owner's Session Manager access is the crew's administrative boundary.

**Observability.** The bootstrap log and the gateway's journal in CloudWatch Logs; the Auto Scaling group's instance health; the Kiro console's heartbeat. A CloudWatch alarm on the group having no in-service instance is created, with an optional SNS topic. Kiro Crew's own OpenTelemetry integration is not configured by the construct.

**Agents working on this repository.** The construct is built by coding agents from issues; they have no AWS write access and never deploy. Unit tests assert the synthesized template (CH-1 to CH-22 are each testable there or in the bootstrap script's own tests); deploying belongs to the consumer.

**Cost.** One always-on instance, a gp3 volume, its snapshots, and the crew's seat from the Kiro credit pool. The construct does not stop the instance outside working hours; scheduled jobs are a reason to keep it running.

## Open questions

| Id | Question | Recommendation | Decides |
| --- | --- | --- | --- |
| Q-1 | Is there an API or CloudFormation resource for creating a shared crew and its Crew API key? | No public one is documented; take the key as a secret and revisit when one appears | Niko |
| Q-2 | Does any shared-crew feature need kiro-cli when chats run on Kiro Crew's own engine? | Install no kiro-cli; confirm on the first deployment that scheduled jobs, sub-agents and memory work | Niko |
| Q-3 | Pin the installer script by SHA-256 by default, or trust the CDN and the script's own verification? | Optional `installerSha256`, unset by default | Niko |
| Q-4 | Can a release read a data home that a newer release has migrated? | Ask the Kiro Crew maintainers; keep the pre-upgrade snapshot either way | Niko |
| Q-5 | Which local signal proves the relay lease is connected: `kirocrew remote-control status --json` or the gateway's tunnel status endpoint? | The tunnel status endpoint; settle on the first deployment | Niko |
| Q-6 | Rotate the key with an SSM document, or by replacing the instance? | The SSM document (CH-23): no downtime beyond a restart | Niko |
| Q-7 | Publish to PyPI as well as npm? | npm with trusted publishing first; add PyPI when someone asks | Niko |
| Q-8 | Should the data home stay at the default `~/.kiro/crew` or move with `KIROCREW_HOME`? | The default path, so the guide's commands work unchanged | Niko |
| Q-9 | Crash-consistent EBS snapshots, or a Kiro Crew native backup? | Snapshots, unless the crew has a supported export | Niko |
| Q-10 | Does any crew feature the team needs require sudo for the `crew` user? | No sudo; revisit if a feature asks for it | Niko |
