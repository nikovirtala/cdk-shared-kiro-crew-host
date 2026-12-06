# cdk-shared-kiro-crew-host

An AWS CDK construct that hosts a [shared Kiro Crew](https://kiro.dev/docs/crew/shared-crews/) on one EC2 instance: a pinned Kiro Crew release, connected to its crew with the Crew API key from Secrets Manager, its state on its own volume, reached over Session Manager and the Kiro relay with no inbound ports.

**Status: early, and running.** The first crew it hosts, [my-shared-kiro-crew](https://github.com/nikovirtala/my-shared-kiro-crew), came up connected on 6 December 2026 (Gate 1 of the plan). Phase 2, safe upgrades (waiting for idle sessions, daily backups, restore from a snapshot, key rotation), is not built yet. The package is `@nikovirtala/cdk-shared-kiro-crew-host` on npm. A deploy creates every AWS resource that hosts the crew, and the instance brings the crew up: it attaches and mounts its data volume, installs the pinned Kiro Crew and kiro-cli, writes the Crew API key where the crew reads it, starts the gateway as a user without sudo, signals CloudFormation once the relay lease is connected, and then reports `Connected` every minute. When something fails, the reason is in the log group's `<instance id>/failure` stream and in the bootstrap-status parameter before the stack rolls back; a failed first create deletes the parameter with the stack, and the log group stays. Tests, a CI job that runs the real installers on Amazon Linux 2023, and a suite that runs its AWS calls against the AWS Emulator cover the rest. The design is [docs/design/shared-crew-host.md](docs/design/shared-crew-host.md), its plan [docs/plan/shared-crew-host.md](docs/plan/shared-crew-host.md); the work is tracked as issues under [docs/issues](docs/issues), and the delivery board is in [docs/delivery](docs/delivery) (open it with `npx serve docs/delivery`).

## Usage

Install it beside `aws-cdk-lib` and `constructs`:

```sh
npm install @nikovirtala/cdk-shared-kiro-crew-host
```

```ts
import { SharedKiroCrewHost, KiroRegion } from "@nikovirtala/cdk-shared-kiro-crew-host";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";

new SharedKiroCrewHost(this, "Crew", {
  vpc,
  vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, availabilityZones: ["eu-north-1a"] },
  apiKeySecret: secretsmanager.Secret.fromSecretNameV2(this, "Key", "kiro-crew/api-key"),
  kiroRegion: KiroRegion.EU_CENTRAL_1,
  kiroCrewVersion: "0.14.2",
  kiroCliVersion: "3.8.2",
  // The SHA-256 of the kiro-cli zip for the instance's architecture (see "Finding the kiro-cli checksum").
  kiroCliSha256: "29649dc29eaed38248d974d180682a1b41b96b64fc2b09ba365bdd23a9cdaa67",
});
```

The subnet's route must reach the internet (a NAT gateway, or a public IP with `associatePublicIpAddress`): the instance needs outbound HTTPS to the Kiro relay, the Kiro Crew CDN, Session Manager, Secrets Manager and CloudWatch.

### Properties

| Property | Default | What it does |
| --- | --- | --- |
| `vpc` | required | The VPC. The construct creates no VPC, NAT gateway or endpoints. |
| `vpcSubnets` | required | Selects the one subnet for the instance and the data volume. A selection that resolves to anything but exactly one subnet is refused. |
| `apiKeySecret` | required | The secret that holds the Crew API key. The instance role may read only this secret. |
| `kiroRegion` | required | The Region of your Kiro profile: `US_EAST_1`, `EU_CENTRAL_1` or `EU_WEST_1`. Independent of the Region the stack is deployed in. |
| `kiroCrewVersion` | required | The exact Kiro Crew release to install, as `X.Y.Z`. The newest one Kiro Crew's stable channel serves to `cli.sh --version` was 0.14.2 on 6 December 2026. |
| `kiroCliVersion` | required | The exact kiro-cli release to install beside it, as `X.Y.Z`. |
| `kiroCliSha256` | required | The SHA-256, as 64 lowercase hex characters, of the kiro-cli zip for the instance's architecture. The bootstrap refuses a download whose digest differs. |
| `instanceType` | `m7g.xlarge` | The instance type. Its architecture must match `architecture`. |
| `architecture` | `InstanceArchitecture.ARM_64` | The instance's CPU architecture. |
| `machineImageId` | latest Amazon Linux 2023, cached in `cdk.context.json` | The image to launch. The cached lookup needs a stack with a concrete account and Region and records the account id in the context file, so a public repository passes an image id. |
| `dataVolumeSize` | `Size.gibibytes(50)` | The size of the encrypted gp3 data volume. |
| `extraPackages` | none | System packages the bootstrap installs with dnf for the agents' work. |
| `permissionsBoundary` | one the construct creates | The instance role's permissions boundary. The created one allows exactly what the role needs. |
| `logRetention` | `RetentionDays.ONE_MONTH` | How long the log group keeps the bootstrap log and the gateway's journal. |
| `bootstrapTimeout` | `Duration.minutes(30)` | How long the group waits for the success signal, on create and on every update. At most 60 minutes. |
| `installerSha256` | not pinned | The SHA-256, as 64 lowercase hex characters, that the Kiro Crew installer script (`https://download.crew.kiro.dev/cli.sh`) must have. |
| `associatePublicIpAddress` | `false` | Whether the instance gets a public IP address. |

The construct exposes the `group`, `launchTemplate`, `role`, `permissionsBoundary`, `securityGroup`, `dataVolume`, `apiKeySecret`, `bootstrapStatusParameter`, `logGroup`, `connectedAlarm`, `noInstanceAlarm` and `sessionManagerCommand` as properties. Don't name `connectedAlarm` as a CloudFormation rollback trigger: CloudFormation watches a trigger during the update too, and the alarm, which treats missing data as breaching, goes off while the old instance is gone and the new one installs, so every upgrade would roll back. Wait for a `Connected` datapoint of 1 after the deploy instead.

### Outputs

| Output | Value |
| --- | --- |
| `GroupName` | The Auto Scaling group's name |
| `DataVolumeId` | The data volume's id |
| `LogGroupName` | The log group's name |
| `BootstrapStatusParameterName` | `/<stack name>/<construct id>/bootstrap-status`, which holds `pending`, then the bootstrap's status or the reason it failed (a failed first create deletes it with the stack: read the log group's `<instance id>/failure` stream) |
| `SessionManagerCommand` | A command that opens a Session Manager shell on the group's instance. It looks the instance up from the group, because the instance id changes on every update. |

### Finding the kiro-cli checksum

The bootstrap installs the musl build of kiro-cli, which has no dependency on the system's glibc. The checksum is that of the zip for the instance's architecture: `kirocli-aarch64-linux-musl.zip` for the default `arm64`, `kirocli-x86_64-linux-musl.zip` for `x86_64`. Kiro publishes each next to the zip:

```sh
curl -fsSL https://prod.download.cli.kiro.dev/stable/3.8.2/kirocli-aarch64-linux-musl.zip.sha256
```

`https://prod.download.cli.kiro.dev/stable/latest/manifest.json` lists the digests of the latest release as well. Raising `kiroCliVersion` means raising `kiroCliSha256` with it.

## What it creates

- An Auto Scaling group of one Amazon Linux 2023 instance, upgraded by terminating the old instance before launching the new one
- An encrypted data volume holding the crew's data home, attached by the instance at boot and snapshotted before a new Kiro Crew version first mounts it (daily snapshots come in Phase 2)
- An instance role capped by a permissions boundary, a security group with no inbound rules, and a log group for the bootstrap and the gateway
- A `Connected` metric published every minute, with alarms on it and on the group having no instance

The instance runs one script, `/usr/local/sbin/kiro-crew-host`, which the user data carries gzipped and runs with `bootstrap`. Its subcommands are `bootstrap`, `run`, `write-keys`, `publish-connected`, `block-imds` and `tunnel-status`. Its log is `/var/log/crew-bootstrap.log` and the gateway's output `/var/log/kirocrew-gateway.log`; the CloudWatch agent ships both to the log group. The `crew` user that runs the gateway has no sudo, and the firewall refuses it the instance metadata service.

## What stays with a person

The construct cannot do these steps: the Kiro console has no API for them.

1. Create the crew, and its Crew API key on the crew's **Other hosts** tab, in **AWS Console → Kiro → Shared Crew**. The console shows the key once.
2. Put the key in the Secrets Manager secret you pass as `apiKeySecret`.
3. Turn MCP tools **On** in **AWS Console → Kiro → Controls**. Without it the crew's scheduled jobs, sub-agents and memory are missing, with no error.
4. Add teammates on the crew's **Users** tab. They come from IAM Identity Center.

The data volume and the log group are retained when a stack is deleted or its first create fails. A failed first create leaves its reason in the log group, in the stream `<instance id>/failure`. The group's name starts with the stack name and the construct id, so find it with `aws logs describe-log-groups --log-group-name-prefix <stack name>-<construct id>`, then read the stream with `aws logs get-log-events`; the bootstrap-status parameter is deleted with the stack. After a failed first deploy, delete the empty volume it left (tagged `KiroCrewHost` with the construct's path) before deploying again. Bringing an existing crew back from a snapshot of its volume (`dataVolumeSnapshotId`) comes in Phase 2.

## Prior art

- Kiro Crew's own launcher, `kirocrew cloud launch`, and its CloudFormation template for personal crews
- [@raindancers/raindancers-crew](https://github.com/raindancers/raindancers-crew), a CDK port of that template
- [4regab/kirocrew-ec2](https://github.com/4regab/kirocrew-ec2), whose persistent-volume handover this construct builds on

## Development

The project is generated by [projen](https://projen.io) with [@nikovirtala/projen-constructs](https://github.com/nikovirtala/projen-constructs). Change `.projenrc.ts`, not the generated files, then run:

```sh
pnpm install
pnpm exec projen          # synthesize the project files
pnpm exec projen build    # ShellCheck the bootstrap, compile with jsii, test, package
```

The bootstrap script, `src/assets/bootstrap.sh`, is tested three ways. `test/bootstrap.test.ts` sources it with `aws`, `kirocrew`, `curl`, `systemctl`, `mount` and the other tools stubbed. `test/emulator.test.ts` runs its AWS calls against the [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/) and is skipped, with a warning, when `aws-emulator` is not on `PATH`. The `real-installers` workflow runs `test/real-installers.sh` in an `amazonlinux:2023` container, so that dnf, Kiro Crew's installer, kiro-cli and mise run for real; start it by hand from the Actions tab with a Kiro Crew version.

## License

MIT. See [LICENSE](LICENSE).
