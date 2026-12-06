# API Reference <a name="API Reference" id="api-reference"></a>

## Constructs <a name="Constructs" id="Constructs"></a>

### SharedKiroCrewHost <a name="SharedKiroCrewHost" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost"></a>

- *Implements:* constructs.IConstruct, constructs.IDependable

Everything that hosts one shared Kiro Crew on one EC2 instance: an Auto Scaling group of exactly one instance, a separate data volume that the instance attaches itself, an instance role capped by a permissions boundary, a security group with no inbound rules, a log group, a bootstrap-status parameter, two alarms and stack outputs.

The instance runs one script, `/usr/local/sbin/kiro-crew-host`, which attaches and mounts the
data volume, installs Kiro Crew, kiro-cli and mise, writes the Crew API key, starts the gateway
and signals CloudFormation once the relay lease is connected.

#### Initializers <a name="Initializers" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer"></a>

```typescript
import { SharedKiroCrewHost } from '@nikovirtala/cdk-shared-kiro-crew-host'

new SharedKiroCrewHost(scope: Construct, id: string, props: SharedKiroCrewHostProps)
```

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer.parameter.scope">scope</a></code> | <code>constructs.Construct</code> | *No description.* |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer.parameter.id">id</a></code> | <code>string</code> | *No description.* |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer.parameter.props">props</a></code> | <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps">SharedKiroCrewHostProps</a></code> | *No description.* |

---

##### `scope`<sup>Required</sup> <a name="scope" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer.parameter.scope"></a>

- *Type:* constructs.Construct

---

##### `id`<sup>Required</sup> <a name="id" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer.parameter.id"></a>

- *Type:* string

---

##### `props`<sup>Required</sup> <a name="props" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.Initializer.parameter.props"></a>

- *Type:* <a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps">SharedKiroCrewHostProps</a>

---

#### Methods <a name="Methods" id="Methods"></a>

| **Name** | **Description** |
| --- | --- |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.toString">toString</a></code> | Returns a string representation of this construct. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.with">with</a></code> | Applies one or more mixins to this construct. |

---

##### `toString` <a name="toString" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.toString"></a>

```typescript
public toString(): string
```

Returns a string representation of this construct.

##### `with` <a name="with" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.with"></a>

```typescript
public with(mixins: ...IMixin[]): IConstruct
```

Applies one or more mixins to this construct.

Mixins are applied in order. The list of constructs is captured at the
start of the call, so constructs added by a mixin will not be visited.
Use multiple `with()` calls if subsequent mixins should apply to added
constructs.

###### `mixins`<sup>Required</sup> <a name="mixins" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.with.parameter.mixins"></a>

- *Type:* ...constructs.IMixin[]

The mixins to apply.

---

#### Static Functions <a name="Static Functions" id="Static Functions"></a>

| **Name** | **Description** |
| --- | --- |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.isConstruct">isConstruct</a></code> | Checks if `x` is a construct. |

---

##### `isConstruct` <a name="isConstruct" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.isConstruct"></a>

```typescript
import { SharedKiroCrewHost } from '@nikovirtala/cdk-shared-kiro-crew-host'

SharedKiroCrewHost.isConstruct(x: any)
```

Checks if `x` is a construct.

Use this method instead of `instanceof` to properly detect `Construct`
instances, even when the construct library is symlinked.

Explanation: in JavaScript, multiple copies of the `constructs` library on
disk are seen as independent, completely different libraries. As a
consequence, the class `Construct` in each copy of the `constructs` library
is seen as a different class, and an instance of one class will not test as
`instanceof` the other class. `npm install` will not create installations
like this, but users may manually symlink construct libraries together or
use a monorepo tool: in those cases, multiple copies of the `constructs`
library can be accidentally installed, and `instanceof` will behave
unpredictably. It is safest to avoid using `instanceof`, and using
this type-testing method instead.

###### `x`<sup>Required</sup> <a name="x" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.isConstruct.parameter.x"></a>

- *Type:* any

Any object.

---

#### Properties <a name="Properties" id="Properties"></a>

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.node">node</a></code> | <code>constructs.Node</code> | The tree node. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.apiKeySecret">apiKeySecret</a></code> | <code>aws-cdk-lib.aws_secretsmanager.ISecret</code> | The secret that holds the Crew API key. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.bootstrapStatusParameter">bootstrapStatusParameter</a></code> | <code>aws-cdk-lib.aws_ssm.StringParameter</code> | The SSM parameter the bootstrap writes its status to, and its failure reason. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.connectedAlarm">connectedAlarm</a></code> | <code>aws-cdk-lib.aws_cloudwatch.Alarm</code> | The alarm on the `Connected` metric being below 1 or missing for 5 minutes. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.dataVolume">dataVolume</a></code> | <code>aws-cdk-lib.aws_ec2.Volume</code> | The encrypted data volume that holds the crew's state, retained when the stack is deleted. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.group">group</a></code> | <code>aws-cdk-lib.aws_autoscaling.AutoScalingGroup</code> | The Auto Scaling group of exactly one instance. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.launchTemplate">launchTemplate</a></code> | <code>aws-cdk-lib.aws_ec2.LaunchTemplate</code> | The launch template the group launches its instance from. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.logGroup">logGroup</a></code> | <code>aws-cdk-lib.aws_logs.LogGroup</code> | The log group for the bootstrap log and the gateway's journal. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.noInstanceAlarm">noInstanceAlarm</a></code> | <code>aws-cdk-lib.aws_cloudwatch.Alarm</code> | The alarm on the group having no instance in service. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.permissionsBoundary">permissionsBoundary</a></code> | <code>aws-cdk-lib.aws_iam.IManagedPolicy</code> | The permissions boundary of the instance role: the given one, or the one the construct created. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.role">role</a></code> | <code>aws-cdk-lib.aws_iam.Role</code> | The instance role. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.securityGroup">securityGroup</a></code> | <code>aws-cdk-lib.aws_ec2.SecurityGroup</code> | The instance's security group, which has no inbound rules. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.sessionManagerCommand">sessionManagerCommand</a></code> | <code>string</code> | The command that opens a Session Manager shell on the group's instance. |

---

##### `node`<sup>Required</sup> <a name="node" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.node"></a>

```typescript
public readonly node: Node;
```

- *Type:* constructs.Node

The tree node.

---

##### `apiKeySecret`<sup>Required</sup> <a name="apiKeySecret" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.apiKeySecret"></a>

```typescript
public readonly apiKeySecret: ISecret;
```

- *Type:* aws-cdk-lib.aws_secretsmanager.ISecret

The secret that holds the Crew API key.

---

##### `bootstrapStatusParameter`<sup>Required</sup> <a name="bootstrapStatusParameter" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.bootstrapStatusParameter"></a>

```typescript
public readonly bootstrapStatusParameter: StringParameter;
```

- *Type:* aws-cdk-lib.aws_ssm.StringParameter

The SSM parameter the bootstrap writes its status to, and its failure reason.

---

##### `connectedAlarm`<sup>Required</sup> <a name="connectedAlarm" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.connectedAlarm"></a>

```typescript
public readonly connectedAlarm: Alarm;
```

- *Type:* aws-cdk-lib.aws_cloudwatch.Alarm

The alarm on the `Connected` metric being below 1 or missing for 5 minutes.

It goes off during
every upgrade, while the old instance is gone and the new one installs, so it is not a
CloudFormation rollback trigger: CloudFormation watches a trigger during the update too.

---

##### `dataVolume`<sup>Required</sup> <a name="dataVolume" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.dataVolume"></a>

```typescript
public readonly dataVolume: Volume;
```

- *Type:* aws-cdk-lib.aws_ec2.Volume

The encrypted data volume that holds the crew's state, retained when the stack is deleted.

---

##### `group`<sup>Required</sup> <a name="group" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.group"></a>

```typescript
public readonly group: AutoScalingGroup;
```

- *Type:* aws-cdk-lib.aws_autoscaling.AutoScalingGroup

The Auto Scaling group of exactly one instance.

---

##### `launchTemplate`<sup>Required</sup> <a name="launchTemplate" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.launchTemplate"></a>

```typescript
public readonly launchTemplate: LaunchTemplate;
```

- *Type:* aws-cdk-lib.aws_ec2.LaunchTemplate

The launch template the group launches its instance from.

---

##### `logGroup`<sup>Required</sup> <a name="logGroup" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.logGroup"></a>

```typescript
public readonly logGroup: LogGroup;
```

- *Type:* aws-cdk-lib.aws_logs.LogGroup

The log group for the bootstrap log and the gateway's journal.

---

##### `noInstanceAlarm`<sup>Required</sup> <a name="noInstanceAlarm" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.noInstanceAlarm"></a>

```typescript
public readonly noInstanceAlarm: Alarm;
```

- *Type:* aws-cdk-lib.aws_cloudwatch.Alarm

The alarm on the group having no instance in service.

---

##### `permissionsBoundary`<sup>Required</sup> <a name="permissionsBoundary" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.permissionsBoundary"></a>

```typescript
public readonly permissionsBoundary: IManagedPolicy;
```

- *Type:* aws-cdk-lib.aws_iam.IManagedPolicy

The permissions boundary of the instance role: the given one, or the one the construct created.

---

##### `role`<sup>Required</sup> <a name="role" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.role"></a>

```typescript
public readonly role: Role;
```

- *Type:* aws-cdk-lib.aws_iam.Role

The instance role.

---

##### `securityGroup`<sup>Required</sup> <a name="securityGroup" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.securityGroup"></a>

```typescript
public readonly securityGroup: SecurityGroup;
```

- *Type:* aws-cdk-lib.aws_ec2.SecurityGroup

The instance's security group, which has no inbound rules.

---

##### `sessionManagerCommand`<sup>Required</sup> <a name="sessionManagerCommand" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHost.property.sessionManagerCommand"></a>

```typescript
public readonly sessionManagerCommand: string;
```

- *Type:* string

The command that opens a Session Manager shell on the group's instance.

It looks the
instance up from the group, because the instance id changes on every update.

---


## Structs <a name="Structs" id="Structs"></a>

### SharedKiroCrewHostProps <a name="SharedKiroCrewHostProps" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps"></a>

Properties of `SharedKiroCrewHost`.

#### Initializer <a name="Initializer" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.Initializer"></a>

```typescript
import { SharedKiroCrewHostProps } from '@nikovirtala/cdk-shared-kiro-crew-host'

const sharedKiroCrewHostProps: SharedKiroCrewHostProps = { ... }
```

#### Properties <a name="Properties" id="Properties"></a>

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.apiKeySecret">apiKeySecret</a></code> | <code>aws-cdk-lib.aws_secretsmanager.ISecret</code> | The Secrets Manager secret that holds the Crew API key, created on the crew's Other hosts tab in AWS Console → Kiro → Shared Crew. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroCliSha256">kiroCliSha256</a></code> | <code>string</code> | The SHA-256, as 64 lowercase hex characters, of the kiro-cli zip for the construct's architecture: `kirocli-aarch64-linux-musl.zip` for arm64, `kirocli-x86_64-linux-musl.zip` for x86_64. The bootstrap refuses a download whose digest differs. The release's manifest, `https://prod.download.cli.kiro.dev/stable/latest/manifest.json`, lists the digests. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroCliVersion">kiroCliVersion</a></code> | <code>string</code> | The exact kiro-cli release to install beside Kiro Crew. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroCrewVersion">kiroCrewVersion</a></code> | <code>string</code> | The exact Kiro Crew release to install, such as `0.16.0`. Changing it replaces the instance. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroRegion">kiroRegion</a></code> | <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion">KiroRegion</a></code> | The Region of the Kiro profile, where the crew was created and where its relay lease is taken. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.vpc">vpc</a></code> | <code>aws-cdk-lib.aws_ec2.IVpc</code> | The VPC the instance runs in. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.vpcSubnets">vpcSubnets</a></code> | <code>aws-cdk-lib.aws_ec2.SubnetSelection</code> | Selects the one subnet the instance and its data volume live in. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.architecture">architecture</a></code> | <code>aws-cdk-lib.aws_ec2.InstanceArchitecture</code> | The CPU architecture of the instance and of the image looked up for it. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.associatePublicIpAddress">associatePublicIpAddress</a></code> | <code>boolean</code> | Whether the instance gets a public IP address, for a subnet that reaches the internet through an internet gateway instead of a NAT gateway. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.bootstrapTimeout">bootstrapTimeout</a></code> | <code>aws-cdk-lib.Duration</code> | How long the group waits for the bootstrap's success signal, on creation and on every update. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.dataVolumeSize">dataVolumeSize</a></code> | <code>aws-cdk-lib.Size</code> | The size of the data volume that holds the crew's state: memory, skills, schedules and sessions. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.extraPackages">extraPackages</a></code> | <code>string[]</code> | Names of operating system packages to install with dnf at bootstrap, for the agents' own work. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.installerSha256">installerSha256</a></code> | <code>string</code> | The SHA-256, as 64 lowercase hex characters, of the Kiro Crew installer script the bootstrap downloads. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.instanceType">instanceType</a></code> | <code>aws-cdk-lib.aws_ec2.InstanceType</code> | The instance type. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.logRetention">logRetention</a></code> | <code>aws-cdk-lib.aws_logs.RetentionDays</code> | How long the log group keeps the bootstrap log and the gateway's journal. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.machineImageId">machineImageId</a></code> | <code>string</code> | The id of the image to launch. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.permissionsBoundary">permissionsBoundary</a></code> | <code>aws-cdk-lib.aws_iam.IManagedPolicy</code> | A managed policy to use as the instance role's permissions boundary. |

---

##### `apiKeySecret`<sup>Required</sup> <a name="apiKeySecret" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.apiKeySecret"></a>

```typescript
public readonly apiKeySecret: ISecret;
```

- *Type:* aws-cdk-lib.aws_secretsmanager.ISecret

The Secrets Manager secret that holds the Crew API key, created on the crew's Other hosts tab in AWS Console → Kiro → Shared Crew.

The instance role may read this secret only.

---

##### `kiroCliSha256`<sup>Required</sup> <a name="kiroCliSha256" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroCliSha256"></a>

```typescript
public readonly kiroCliSha256: string;
```

- *Type:* string

The SHA-256, as 64 lowercase hex characters, of the kiro-cli zip for the construct's architecture: `kirocli-aarch64-linux-musl.zip` for arm64, `kirocli-x86_64-linux-musl.zip` for x86_64. The bootstrap refuses a download whose digest differs. The release's manifest, `https://prod.download.cli.kiro.dev/stable/latest/manifest.json`, lists the digests.

---

##### `kiroCliVersion`<sup>Required</sup> <a name="kiroCliVersion" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroCliVersion"></a>

```typescript
public readonly kiroCliVersion: string;
```

- *Type:* string

The exact kiro-cli release to install beside Kiro Crew.

Changing it replaces the instance.

---

##### `kiroCrewVersion`<sup>Required</sup> <a name="kiroCrewVersion" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroCrewVersion"></a>

```typescript
public readonly kiroCrewVersion: string;
```

- *Type:* string

The exact Kiro Crew release to install, such as `0.16.0`. Changing it replaces the instance.

---

##### `kiroRegion`<sup>Required</sup> <a name="kiroRegion" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.kiroRegion"></a>

```typescript
public readonly kiroRegion: KiroRegion;
```

- *Type:* <a href="#@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion">KiroRegion</a>

The Region of the Kiro profile, where the crew was created and where its relay lease is taken.

It is independent of the Region the stack is deployed in.

---

##### `vpc`<sup>Required</sup> <a name="vpc" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.vpc"></a>

```typescript
public readonly vpc: IVpc;
```

- *Type:* aws-cdk-lib.aws_ec2.IVpc

The VPC the instance runs in.

The construct creates no VPC, NAT gateway or endpoints; the
selected subnet must route outbound HTTPS traffic.

---

##### `vpcSubnets`<sup>Required</sup> <a name="vpcSubnets" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.vpcSubnets"></a>

```typescript
public readonly vpcSubnets: SubnetSelection;
```

- *Type:* aws-cdk-lib.aws_ec2.SubnetSelection

Selects the one subnet the instance and its data volume live in.

The selection must resolve
to exactly one subnet, because the data volume can only follow the instance within one
Availability Zone.

---

##### `architecture`<sup>Optional</sup> <a name="architecture" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.architecture"></a>

```typescript
public readonly architecture: InstanceArchitecture;
```

- *Type:* aws-cdk-lib.aws_ec2.InstanceArchitecture
- *Default:* InstanceArchitecture.ARM_64

The CPU architecture of the instance and of the image looked up for it.

---

##### `associatePublicIpAddress`<sup>Optional</sup> <a name="associatePublicIpAddress" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.associatePublicIpAddress"></a>

```typescript
public readonly associatePublicIpAddress: boolean;
```

- *Type:* boolean
- *Default:* false

Whether the instance gets a public IP address, for a subnet that reaches the internet through an internet gateway instead of a NAT gateway.

---

##### `bootstrapTimeout`<sup>Optional</sup> <a name="bootstrapTimeout" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.bootstrapTimeout"></a>

```typescript
public readonly bootstrapTimeout: Duration;
```

- *Type:* aws-cdk-lib.Duration
- *Default:* Duration.minutes(30)

How long the group waits for the bootstrap's success signal, on creation and on every update.

CloudFormation caps this at one hour, so the construct refuses a longer time.

---

##### `dataVolumeSize`<sup>Optional</sup> <a name="dataVolumeSize" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.dataVolumeSize"></a>

```typescript
public readonly dataVolumeSize: Size;
```

- *Type:* aws-cdk-lib.Size
- *Default:* Size.gibibytes(50)

The size of the data volume that holds the crew's state: memory, skills, schedules and sessions.

---

##### `extraPackages`<sup>Optional</sup> <a name="extraPackages" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.extraPackages"></a>

```typescript
public readonly extraPackages: string[];
```

- *Type:* string[]
- *Default:* no extra packages

Names of operating system packages to install with dnf at bootstrap, for the agents' own work.

Names are limited to letters, digits and `. _ + -`.

---

##### `installerSha256`<sup>Optional</sup> <a name="installerSha256" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.installerSha256"></a>

```typescript
public readonly installerSha256: string;
```

- *Type:* string
- *Default:* the installer is not pinned

The SHA-256, as 64 lowercase hex characters, of the Kiro Crew installer script the bootstrap downloads.

When it is set the bootstrap refuses an installer whose digest differs.

---

##### `instanceType`<sup>Optional</sup> <a name="instanceType" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.instanceType"></a>

```typescript
public readonly instanceType: InstanceType;
```

- *Type:* aws-cdk-lib.aws_ec2.InstanceType
- *Default:* m7g.xlarge (4 vCPU, 16 GiB)

The instance type.

Its architecture must match `architecture`.

---

##### `logRetention`<sup>Optional</sup> <a name="logRetention" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.logRetention"></a>

```typescript
public readonly logRetention: RetentionDays;
```

- *Type:* aws-cdk-lib.aws_logs.RetentionDays
- *Default:* RetentionDays.ONE_MONTH

How long the log group keeps the bootstrap log and the gateway's journal.

---

##### `machineImageId`<sup>Optional</sup> <a name="machineImageId" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.machineImageId"></a>

```typescript
public readonly machineImageId: string;
```

- *Type:* string
- *Default:* the latest Amazon Linux 2023 image, cached in the CDK context

The id of the image to launch.

When it is not given, the latest Amazon Linux 2023 image for
the architecture is looked up once and cached in `cdk.context.json`, which needs a stack
with a concrete account and Region. CDK records the account id in that context entry, so a
public repository should pass an image id.

---

##### `permissionsBoundary`<sup>Optional</sup> <a name="permissionsBoundary" id="@nikovirtala/cdk-shared-kiro-crew-host.SharedKiroCrewHostProps.property.permissionsBoundary"></a>

```typescript
public readonly permissionsBoundary: IManagedPolicy;
```

- *Type:* aws-cdk-lib.aws_iam.IManagedPolicy
- *Default:* a managed policy the construct creates, which allows exactly what the role needs

A managed policy to use as the instance role's permissions boundary.

---



## Enums <a name="Enums" id="Enums"></a>

### KiroRegion <a name="KiroRegion" id="@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion"></a>

The Regions of a Kiro profile that Kiro Crew leases its place on the relay in.

These are the Regions that Kiro Crew's remote crew documentation lists for
`tunnel.relay_lease_region`.

#### Members <a name="Members" id="Members"></a>

| **Name** | **Description** |
| --- | --- |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion.US_EAST_1">US_EAST_1</a></code> | US East (N. |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion.EU_CENTRAL_1">EU_CENTRAL_1</a></code> | Europe (Frankfurt). |
| <code><a href="#@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion.EU_WEST_1">EU_WEST_1</a></code> | Europe (Ireland). |

---

##### `US_EAST_1` <a name="US_EAST_1" id="@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion.US_EAST_1"></a>

US East (N.

Virginia).

---


##### `EU_CENTRAL_1` <a name="EU_CENTRAL_1" id="@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion.EU_CENTRAL_1"></a>

Europe (Frankfurt).

---


##### `EU_WEST_1` <a name="EU_WEST_1" id="@nikovirtala/cdk-shared-kiro-crew-host.KiroRegion.EU_WEST_1"></a>

Europe (Ireland).

---

