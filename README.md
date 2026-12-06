# cdk-shared-kiro-crew-host

An AWS CDK construct that hosts a [shared Kiro Crew](https://kiro.dev/docs/crew/shared-crews/) on one EC2 instance: a pinned Kiro Crew release, connected to its crew with the Crew API key from Secrets Manager, its state on its own volume, reached over Session Manager and the Kiro relay with no inbound ports.

**Status: the resources are built, the bootstrap is not.** The package is `@nikovirtala/cdk-shared-kiro-crew-host` on npm. The current release creates every AWS resource that hosts the crew, but its bootstrap is a placeholder that signals failure, so **it brings up no crew and a deployment of it rolls back** until the real bootstrap (task 1.2) ships. The design is [docs/design/shared-crew-host.md](docs/design/shared-crew-host.md), its plan [docs/plan/shared-crew-host.md](docs/plan/shared-crew-host.md); the work is tracked as issues under [docs/issues](docs/issues), and the delivery board is in [docs/delivery](docs/delivery) (open it with `npx serve docs/delivery`).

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
  kiroCrewVersion: "0.16.0",
  kiroCliVersion: "<pinned kiro-cli version>",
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
| `kiroCrewVersion` | required | The exact Kiro Crew release to install. |
| `kiroCliVersion` | required | The exact kiro-cli release to install beside it. |
| `instanceType` | `m7g.xlarge` | The instance type. Its architecture must match `architecture`. |
| `architecture` | `InstanceArchitecture.ARM_64` | The instance's CPU architecture. |
| `machineImageId` | latest Amazon Linux 2023, cached in `cdk.context.json` | The image to launch. The cached lookup needs a stack with a concrete account and Region and records the account id in the context file, so a public repository passes an image id. |
| `dataVolumeSize` | `Size.gibibytes(50)` | The size of the encrypted gp3 data volume. |
| `extraPackages` | none | System packages the bootstrap installs with dnf for the agents' work. |
| `permissionsBoundary` | one the construct creates | The instance role's permissions boundary. The created one allows exactly what the role needs. |
| `logRetention` | `RetentionDays.ONE_MONTH` | How long the log group keeps the bootstrap log and the gateway's journal. |
| `bootstrapTimeout` | `Duration.minutes(30)` | How long the group waits for the success signal, on create and on every update. At most 60 minutes. |
| `installerSha256` | not pinned | The SHA-256 the Kiro Crew installer script must have. |
| `associatePublicIpAddress` | `false` | Whether the instance gets a public IP address. |

The construct exposes the `group`, `launchTemplate`, `role`, `permissionsBoundary`, `securityGroup`, `dataVolume`, `apiKeySecret`, `bootstrapStatusParameter`, `logGroup`, `connectedAlarm`, `noInstanceAlarm` and `sessionManagerCommand` as properties. A pipeline can name `connectedAlarm` as a CloudFormation rollback trigger.

### Outputs

| Output | Value |
| --- | --- |
| `GroupName` | The Auto Scaling group's name |
| `DataVolumeId` | The data volume's id |
| `LogGroupName` | The log group's name |
| `BootstrapStatusParameterName` | `/<stack name>/<construct id>/bootstrap-status`, which holds `pending`, then the bootstrap's status or the reason it failed |
| `SessionManagerCommand` | A command that opens a Session Manager shell on the group's instance. It looks the instance up from the group, because the instance id changes on every update. |

## What it will create

- An Auto Scaling group of one Amazon Linux 2023 instance, upgraded by terminating the old instance before launching the new one
- An encrypted data volume holding the crew's data home, attached by the instance at boot, snapshotted daily and before every version change
- An instance role capped by a permissions boundary, a security group with no inbound rules, and a log group for the bootstrap and the gateway
- A `Connected` metric published every minute, with alarms on it and on the group having no instance

## What stays with a person

The construct cannot do these steps: the Kiro console has no API for them.

1. Create the crew, and its Crew API key on the crew's **Other hosts** tab, in **AWS Console → Kiro → Shared Crew**. The console shows the key once.
2. Put the key in the Secrets Manager secret you pass as `apiKeySecret`.
3. Turn MCP tools **On** in **AWS Console → Kiro → Controls**. Without it the crew's scheduled jobs, sub-agents and memory are missing, with no error.
4. Add teammates on the crew's **Users** tab. They come from IAM Identity Center.

The data volume is retained when a stack is deleted or its first create fails. After a failed first deploy, delete the empty volume it left (tagged `KiroCrewHost` with the construct's path) before deploying again; to bring an existing crew back, pass a snapshot of its volume as `dataVolumeSnapshotId`.

## Prior art

- Kiro Crew's own launcher, `kirocrew cloud launch`, and its CloudFormation template for personal crews
- [@raindancers/raindancers-crew](https://github.com/raindancers/raindancers-crew), a CDK port of that template
- [4regab/kirocrew-ec2](https://github.com/4regab/kirocrew-ec2), whose persistent-volume handover this construct builds on

## Development

The project is generated by [projen](https://projen.io) with [@nikovirtala/projen-constructs](https://github.com/nikovirtala/projen-constructs). Change `.projenrc.ts`, not the generated files, then run:

```sh
pnpm install
pnpm exec projen          # synthesize the project files
pnpm exec projen build    # compile with jsii, test, package
```

## License

MIT. See [LICENSE](LICENSE).
