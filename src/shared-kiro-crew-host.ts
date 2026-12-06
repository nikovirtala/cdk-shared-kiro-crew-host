import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Aws, CfnOutput, Duration, Lazy, RemovalPolicy, Size, Stack, Tags } from "aws-cdk-lib";
import {
    AutoScalingGroup,
    type CfnAutoScalingGroup,
    GroupMetric,
    GroupMetrics,
    ScalingProcess,
    Signals,
    UpdatePolicy,
} from "aws-cdk-lib/aws-autoscaling";
import { Alarm, ComparisonOperator, Metric, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import {
    AmazonLinuxCpuType,
    BlockDeviceVolume,
    EbsDeviceVolumeType,
    type IMachineImage,
    InstanceArchitecture,
    InstanceType,
    type ISubnet,
    type IVpc,
    LaunchTemplate,
    MachineImage,
    OperatingSystemType,
    SecurityGroup,
    type SubnetSelection,
    UserData,
    Volume,
} from "aws-cdk-lib/aws-ec2";
import { type IManagedPolicy, ManagedPolicy, PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { ISecret } from "aws-cdk-lib/aws-secretsmanager";
import { StringParameter } from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";

/**
 * The CloudWatch namespace the host publishes its `Connected` metric to, and the only namespace
 * the instance role may publish to.
 */
const METRIC_NAMESPACE = "KiroCrewHost";

/** The tag, valued with the construct's path, that marks the data volume and the instance. */
const TAG_KEY = "KiroCrewHost";

/** The file the user data writes the construct's settings to. */
const ENV_FILE = "/etc/kiro-crew-host/env";

/** The file the user data writes the shipped script to, then runs with `bootstrap`. */
const SCRIPT_FILE = "/usr/local/sbin/kiro-crew-host";

/** The longest `bootstrapTimeout` CloudFormation accepts for a rolling update's pause time. */
const MAX_BOOTSTRAP_TIMEOUT = Duration.hours(1);

/**
 * The actions `AmazonSSMManagedInstanceCore` allows, repeated for the boundary this construct
 * creates, so that the boundary does not cut Session Manager off.
 */
const SSM_CORE_ACTIONS = [
    "ssm:DescribeAssociation",
    "ssm:GetDeployablePatchSnapshotForInstance",
    "ssm:GetDocument",
    "ssm:DescribeDocument",
    "ssm:GetManifest",
    "ssm:GetParameter",
    "ssm:GetParameters",
    "ssm:ListAssociations",
    "ssm:ListInstanceAssociations",
    "ssm:PutInventory",
    "ssm:PutComplianceItems",
    "ssm:PutConfigurePackageResult",
    "ssm:UpdateAssociationStatus",
    "ssm:UpdateInstanceAssociationStatus",
    "ssm:UpdateInstanceInformation",
    "ssmmessages:CreateControlChannel",
    "ssmmessages:CreateDataChannel",
    "ssmmessages:OpenControlChannel",
    "ssmmessages:OpenDataChannel",
    "ec2messages:AcknowledgeMessage",
    "ec2messages:DeleteMessage",
    "ec2messages:FailMessage",
    "ec2messages:GetEndpoint",
    "ec2messages:GetMessages",
    "ec2messages:SendReply",
];

/**
 * The Regions of a Kiro profile that Kiro Crew leases its place on the relay in.
 *
 * These are the Regions that Kiro Crew's remote crew documentation lists for
 * `tunnel.relay_lease_region`.
 */
export enum KiroRegion {
    /** US East (N. Virginia). */
    US_EAST_1 = "us-east-1",
    /** Europe (Frankfurt). */
    EU_CENTRAL_1 = "eu-central-1",
    /** Europe (Ireland). */
    EU_WEST_1 = "eu-west-1",
}

/**
 * Properties of `SharedKiroCrewHost`.
 */
export interface SharedKiroCrewHostProps {
    /**
     * The VPC the instance runs in. The construct creates no VPC, NAT gateway or endpoints; the
     * selected subnet must route outbound HTTPS traffic.
     */
    readonly vpc: IVpc;

    /**
     * Selects the one subnet the instance and its data volume live in. The selection must resolve
     * to exactly one subnet, because the data volume can only follow the instance within one
     * Availability Zone.
     */
    readonly vpcSubnets: SubnetSelection;

    /**
     * The Secrets Manager secret that holds the Crew API key, created on the crew's Other hosts
     * tab in AWS Console → Kiro → Shared Crew. The instance role may read this secret only.
     */
    readonly apiKeySecret: ISecret;

    /**
     * The Region of the Kiro profile, where the crew was created and where its relay lease is
     * taken. It is independent of the Region the stack is deployed in.
     */
    readonly kiroRegion: KiroRegion;

    /**
     * The exact Kiro Crew release to install, such as `0.16.0`. Changing it replaces the instance.
     */
    readonly kiroCrewVersion: string;

    /**
     * The exact kiro-cli release to install beside Kiro Crew. Changing it replaces the instance.
     */
    readonly kiroCliVersion: string;

    /**
     * The SHA-256, as 64 lowercase hex characters, of the kiro-cli zip for the construct's
     * architecture: `kirocli-aarch64-linux-musl.zip` for arm64, `kirocli-x86_64-linux-musl.zip`
     * for x86_64. The bootstrap refuses a download whose digest differs. The release's manifest,
     * `https://prod.download.cli.kiro.dev/stable/latest/manifest.json`, lists the digests.
     */
    readonly kiroCliSha256: string;

    /**
     * The instance type. Its architecture must match `architecture`.
     *
     * @default m7g.xlarge (4 vCPU, 16 GiB)
     */
    readonly instanceType?: InstanceType;

    /**
     * The CPU architecture of the instance and of the image looked up for it.
     *
     * @default InstanceArchitecture.ARM_64
     */
    readonly architecture?: InstanceArchitecture;

    /**
     * The id of the image to launch. When it is not given, the latest Amazon Linux 2023 image for
     * the architecture is looked up once and cached in `cdk.context.json`, which needs a stack
     * with a concrete account and Region. CDK records the account id in that context entry, so a
     * public repository should pass an image id.
     *
     * @default - the latest Amazon Linux 2023 image, cached in the CDK context
     */
    readonly machineImageId?: string;

    /**
     * The size of the data volume that holds the crew's state: memory, skills, schedules and
     * sessions.
     *
     * @default Size.gibibytes(50)
     */
    readonly dataVolumeSize?: Size;

    /**
     * Names of operating system packages to install with dnf at bootstrap, for the agents' own
     * work. Names are limited to letters, digits and `. _ + -`.
     *
     * @default - no extra packages
     */
    readonly extraPackages?: string[];

    /**
     * A managed policy to use as the instance role's permissions boundary.
     *
     * @default - a managed policy the construct creates, which allows exactly what the role needs
     */
    readonly permissionsBoundary?: IManagedPolicy;

    /**
     * How long the log group keeps the bootstrap log and the gateway's journal.
     *
     * @default RetentionDays.ONE_MONTH
     */
    readonly logRetention?: RetentionDays;

    /**
     * How long the group waits for the bootstrap's success signal, on creation and on every update.
     * CloudFormation caps this at one hour, so the construct refuses a longer time.
     *
     * @default Duration.minutes(30)
     */
    readonly bootstrapTimeout?: Duration;

    /**
     * The SHA-256, as 64 lowercase hex characters, of the Kiro Crew installer script the bootstrap
     * downloads. When it is set the bootstrap refuses an installer whose digest differs.
     *
     * @default - the installer is not pinned
     */
    readonly installerSha256?: string;

    /**
     * Whether the instance gets a public IP address, for a subnet that reaches the internet
     * through an internet gateway instead of a NAT gateway.
     *
     * @default false
     */
    readonly associatePublicIpAddress?: boolean;
}

/**
 * Everything that hosts one shared Kiro Crew on one EC2 instance: an Auto Scaling group of exactly
 * one instance, a separate data volume that the instance attaches itself, an instance role capped
 * by a permissions boundary, a security group with no inbound rules, a log group, a
 * bootstrap-status parameter, two alarms and stack outputs.
 *
 * The instance runs one script, `/usr/local/sbin/kiro-crew-host`, which attaches and mounts the
 * data volume, installs Kiro Crew, kiro-cli and mise, writes the Crew API key, starts the gateway
 * and signals CloudFormation once the relay lease is connected.
 */
export class SharedKiroCrewHost extends Construct {
    /** The Auto Scaling group of exactly one instance. */
    public readonly group: AutoScalingGroup;

    /** The launch template the group launches its instance from. */
    public readonly launchTemplate: LaunchTemplate;

    /** The instance role. */
    public readonly role: Role;

    /** The permissions boundary of the instance role: the given one, or the one the construct created. */
    public readonly permissionsBoundary: IManagedPolicy;

    /** The instance's security group, which has no inbound rules. */
    public readonly securityGroup: SecurityGroup;

    /** The encrypted data volume that holds the crew's state, retained when the stack is deleted. */
    public readonly dataVolume: Volume;

    /** The secret that holds the Crew API key. */
    public readonly apiKeySecret: ISecret;

    /** The SSM parameter the bootstrap writes its status to, and its failure reason. */
    public readonly bootstrapStatusParameter: StringParameter;

    /** The log group for the bootstrap log and the gateway's journal. */
    public readonly logGroup: LogGroup;

    /**
     * The alarm on the `Connected` metric being below 1 or missing for 5 minutes. It goes off during
     * every upgrade, while the old instance is gone and the new one installs, so it is not a
     * CloudFormation rollback trigger: CloudFormation watches a trigger during the update too.
     */
    public readonly connectedAlarm: Alarm;

    /** The alarm on the group having no instance in service. */
    public readonly noInstanceAlarm: Alarm;

    /**
     * The command that opens a Session Manager shell on the group's instance. It looks the
     * instance up from the group, because the instance id changes on every update.
     */
    public readonly sessionManagerCommand: string;

    constructor(scope: Construct, id: string, props: SharedKiroCrewHostProps) {
        super(scope, id);

        const stack = Stack.of(this);
        const bootstrapTimeout = props.bootstrapTimeout ?? Duration.minutes(30);
        const architecture = props.architecture ?? InstanceArchitecture.ARM_64;
        const instanceType = props.instanceType ?? new InstanceType("m7g.xlarge");

        for (const [property, value] of [
            ["kiroCrewVersion", props.kiroCrewVersion],
            ["kiroCliVersion", props.kiroCliVersion],
        ] as const) {
            if (!/^\d+\.\d+\.\d+$/.test(value)) {
                throw new Error(`${property} must be a version like 1.2.3 (X.Y.Z); got "${value}"`);
            }
        }
        for (const [property, value] of [
            ["kiroCliSha256", props.kiroCliSha256],
            ["installerSha256", props.installerSha256],
        ] as const) {
            if (value !== undefined && !/^[0-9a-f]{64}$/.test(value)) {
                throw new Error(`${property} must be 64 lowercase hex characters (a SHA-256); got "${value}"`);
            }
        }
        if (bootstrapTimeout.toSeconds() > MAX_BOOTSTRAP_TIMEOUT.toSeconds()) {
            throw new Error(
                `bootstrapTimeout must not be longer than 60 minutes, which is the longest pause time CloudFormation accepts for a rolling update; got ${bootstrapTimeout.toMinutes({ integral: false })} minutes`,
            );
        }
        if (instanceType.architecture !== architecture) {
            throw new Error(
                `instanceType ${instanceType.toString()} has the ${instanceType.architecture} architecture, but architecture is ${architecture}; change one so they match`,
            );
        }
        for (const name of props.extraPackages ?? []) {
            if (!/^[A-Za-z0-9._+-]+$/.test(name)) {
                throw new Error(
                    `extraPackages contains "${name}", which is not a package name: use letters, digits and . _ + -`,
                );
            }
        }
        const subnet = this.selectOneSubnet(props.vpc, props.vpcSubnets);

        this.apiKeySecret = props.apiKeySecret;

        this.securityGroup = new SecurityGroup(this, "SecurityGroup", {
            vpc: props.vpc,
            description: "Shared Kiro Crew host: no inbound rules, all outbound traffic",
            allowAllOutbound: true,
        });

        this.dataVolume = new Volume(this, "DataVolume", {
            availabilityZone: subnet.availabilityZone,
            size: props.dataVolumeSize ?? Size.gibibytes(50),
            volumeType: EbsDeviceVolumeType.GP3,
            encrypted: true,
            removalPolicy: RemovalPolicy.RETAIN,
        });
        Tags.of(this.dataVolume).add(TAG_KEY, this.node.path);

        this.logGroup = new LogGroup(this, "LogGroup", {
            retention: props.logRetention ?? RetentionDays.ONE_MONTH,
            // CH-41: the reason a failed first create leaves is in this group, because the stack deletes
            // the bootstrap-status parameter when that create rolls back. Retained, stated here so a
            // later default change in aws-cdk-lib cannot drop it.
            removalPolicy: RemovalPolicy.RETAIN,
        });

        this.bootstrapStatusParameter = new StringParameter(this, "BootstrapStatus", {
            parameterName: `/${stack.stackName}/${id}/bootstrap-status`,
            stringValue: "pending",
            description: "Status of the shared Kiro Crew host's bootstrap, and the reason it failed",
        });

        // The role, and the boundary that caps it, are built from the same statements.
        this.permissionsBoundary =
            props.permissionsBoundary ??
            new ManagedPolicy(this, "PermissionsBoundary", {
                description: "Caps the shared Kiro Crew host's instance role to what it needs",
                statements: [
                    ...this.instancePermissions(),
                    ...this.secretPermissions(),
                    ...this.grantedElsewherePermissions(),
                ],
            });
        this.role = new Role(this, "Role", {
            assumedBy: new ServicePrincipal("ec2.amazonaws.com"),
            description: "Shared Kiro Crew host instance role",
            managedPolicies: [ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore")],
            permissionsBoundary: this.permissionsBoundary,
        });
        for (const statement of [...this.instancePermissions(), ...this.secretPermissions()]) {
            this.role.addToPolicy(statement);
        }

        this.launchTemplate = new LaunchTemplate(this, "LaunchTemplate", {
            machineImage: this.machineImage(props.machineImageId, architecture),
            instanceType,
            role: this.role,
            securityGroup: this.securityGroup,
            userData: this.userData(props, bootstrapTimeout),
            requireImdsv2: true,
            httpPutResponseHopLimit: 1,
            associatePublicIpAddress: props.associatePublicIpAddress ?? false,
            blockDevices: [
                {
                    deviceName: "/dev/xvda",
                    volume: BlockDeviceVolume.ebs(30, {
                        volumeType: EbsDeviceVolumeType.GP3,
                        encrypted: true,
                        deleteOnTermination: true,
                    }),
                },
            ],
        });

        this.group = new AutoScalingGroup(this, "Group", {
            vpc: props.vpc,
            vpcSubnets: { subnets: [subnet] },
            launchTemplate: this.launchTemplate,
            minCapacity: 1,
            maxCapacity: 1,
            desiredCapacity: 1,
            groupMetrics: [new GroupMetrics(GroupMetric.IN_SERVICE_INSTANCES)],
            signals: Signals.waitForCount(1, { timeout: bootstrapTimeout }),
            updatePolicy: UpdatePolicy.rollingUpdate({
                minInstancesInService: 0,
                maxBatchSize: 1,
                waitOnResourceSignals: true,
                pauseTime: bootstrapTimeout,
                suspendProcesses: [
                    ScalingProcess.HEALTH_CHECK,
                    ScalingProcess.REPLACE_UNHEALTHY,
                    ScalingProcess.AZ_REBALANCE,
                    ScalingProcess.ALARM_NOTIFICATION,
                    ScalingProcess.SCHEDULED_ACTIONS,
                ],
            }),
        });
        Tags.of(this.group).add(TAG_KEY, this.node.path);

        this.connectedAlarm = new Alarm(this, "ConnectedAlarm", {
            alarmDescription: "The shared Kiro Crew is not connected to the relay",
            metric: new Metric({
                namespace: METRIC_NAMESPACE,
                metricName: "Connected",
                dimensionsMap: { ConstructId: id },
                statistic: "Minimum",
                period: Duration.minutes(1),
            }),
            threshold: 1,
            comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
            evaluationPeriods: 5,
            datapointsToAlarm: 5,
            treatMissingData: TreatMissingData.BREACHING,
        });
        this.noInstanceAlarm = new Alarm(this, "NoInstanceAlarm", {
            alarmDescription: "The shared Kiro Crew's Auto Scaling group has no instance in service",
            metric: new Metric({
                namespace: "AWS/AutoScaling",
                metricName: "GroupInServiceInstances",
                dimensionsMap: { AutoScalingGroupName: this.group.autoScalingGroupName },
                statistic: "Minimum",
                period: Duration.minutes(1),
            }),
            threshold: 1,
            comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
            evaluationPeriods: 5,
            datapointsToAlarm: 5,
            treatMissingData: TreatMissingData.BREACHING,
        });

        this.sessionManagerCommand = [
            "aws ssm start-session",
            `--region ${stack.region}`,
            `--target $(aws autoscaling describe-auto-scaling-groups --region ${stack.region}`,
            `--auto-scaling-group-names ${this.group.autoScalingGroupName}`,
            '--query "AutoScalingGroups[0].Instances[0].InstanceId" --output text)',
        ].join(" ");

        new CfnOutput(this, "GroupName", {
            value: this.group.autoScalingGroupName,
            description: "The shared Kiro Crew host's Auto Scaling group",
        });
        new CfnOutput(this, "DataVolumeId", {
            value: this.dataVolume.volumeId,
            description: "The data volume that holds the crew's state; it is retained when the stack is deleted",
        });
        new CfnOutput(this, "LogGroupName", {
            value: this.logGroup.logGroupName,
            description: "The log group for the bootstrap log and the gateway's journal",
        });
        new CfnOutput(this, "BootstrapStatusParameterName", {
            value: this.bootstrapStatusParameter.parameterName,
            description: "The SSM parameter that holds the bootstrap's status and the reason it failed",
        });
        new CfnOutput(this, "SessionManagerCommand", {
            value: this.sessionManagerCommand,
            description: "Opens a Session Manager shell on the host's instance",
        });
    }

    /**
     * The statements the instance role gets, apart from the secret's and Session Manager's. The role
     * and its permissions boundary both take them from here: a permission added here reaches both.
     */
    private instancePermissions(): PolicyStatement[] {
        const stack = Stack.of(this);
        const volumeArn = stack.formatArn({
            service: "ec2",
            resource: "volume",
            resourceName: this.dataVolume.volumeId,
        });
        const instanceArn = stack.formatArn({ service: "ec2", resource: "instance", resourceName: "*" });
        const snapshotArn = stack.formatArn({ service: "ec2", account: "", resource: "snapshot", resourceName: "*" });

        return [
            new PolicyStatement({ actions: ["ec2:AttachVolume"], resources: [volumeArn] }),
            new PolicyStatement({
                actions: ["ec2:AttachVolume"],
                resources: [instanceArn],
                conditions: { StringEquals: { [`aws:ResourceTag/${TAG_KEY}`]: this.node.path } },
            }),
            new PolicyStatement({ actions: ["ec2:CreateSnapshot"], resources: [volumeArn, snapshotArn] }),
            new PolicyStatement({
                actions: ["ec2:CreateTags"],
                resources: [snapshotArn],
                conditions: { StringEquals: { "ec2:CreateAction": "CreateSnapshot" } },
            }),
            new PolicyStatement({ actions: ["ec2:DescribeVolumes"], resources: ["*"] }),
            new PolicyStatement({
                actions: ["ssm:PutParameter"],
                resources: [this.bootstrapStatusParameter.parameterArn],
            }),
            new PolicyStatement({
                actions: ["cloudwatch:PutMetricData"],
                resources: ["*"],
                conditions: { StringEquals: { "cloudwatch:namespace": METRIC_NAMESPACE } },
            }),
            new PolicyStatement({
                actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
                resources: [this.logGroup.logGroupArn],
            }),
        ];
    }

    /**
     * Reading the secret, and decrypting it with its customer managed key when it has one. These
     * are written out instead of granted with `ISecret.grantRead`, for two reasons. The role and
     * its boundary then hold the same statements. And `grantRead` puts the key's grant into the
     * key's own policy, naming the role: with a secret and a key of the same app, the key would
     * depend on the role, the role on its boundary, and the boundary on the secret and the key,
     * which CloudFormation refuses as a cycle.
     */
    private secretPermissions(): PolicyStatement[] {
        const secret = this.apiKeySecret;
        const statements = [
            new PolicyStatement({
                actions: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
                resources: [secret.secretFullArn ?? `${secret.secretArn}-??????`],
            }),
        ];
        if (secret.encryptionKey) {
            statements.push(
                new PolicyStatement({
                    actions: ["kms:Decrypt"],
                    resources: [secret.encryptionKey.keyArn],
                    conditions: {
                        StringEquals: { "kms:ViaService": `secretsmanager.${Stack.of(this).region}.amazonaws.com` },
                    },
                }),
            );
        }
        return statements;
    }

    /**
     * What the boundary adds for what the role gets from elsewhere: Session Manager's managed
     * policy, and the signal CDK lets the role send for the group's creation policy.
     */
    private grantedElsewherePermissions(): PolicyStatement[] {
        return [
            new PolicyStatement({ actions: SSM_CORE_ACTIONS, resources: ["*"] }),
            new PolicyStatement({ actions: ["cloudformation:SignalResource"], resources: [Aws.STACK_ID] }),
        ];
    }

    private selectOneSubnet(vpc: IVpc, selection: SubnetSelection): ISubnet {
        let subnets: ISubnet[];
        try {
            subnets = vpc.selectSubnets(selection).subnets;
        } catch (error) {
            throw new Error(`vpcSubnets selects no subnet: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (subnets.length !== 1) {
            throw new Error(
                `vpcSubnets must select exactly one subnet, because the data volume can only follow the instance within one Availability Zone; it selects ${subnets.length}. Narrow it with availabilityZones or subnetFilters`,
            );
        }
        return subnets[0];
    }

    private machineImage(machineImageId: string | undefined, architecture: InstanceArchitecture): IMachineImage {
        if (machineImageId !== undefined) {
            return {
                getImage: () => ({
                    imageId: machineImageId,
                    osType: OperatingSystemType.LINUX,
                    userData: UserData.forLinux(),
                }),
            };
        }
        return MachineImage.latestAmazonLinux2023({
            cpuType:
                architecture === InstanceArchitecture.ARM_64 ? AmazonLinuxCpuType.ARM_64 : AmazonLinuxCpuType.X86_64,
            cachedInContext: true,
        });
    }

    /**
     * The user data does two things: it writes the construct's settings to one env file, and it
     * hands over to the shipped script, `assets/bootstrap.sh`.
     */
    private userData(props: SharedKiroCrewHostProps, bootstrapTimeout: Duration): UserData {
        const stack = Stack.of(this);
        const groupLogicalId = Lazy.string({
            produce: () => stack.getLogicalId(this.group.node.defaultChild as CfnAutoScalingGroup),
        });
        const settings: Record<string, string | undefined> = {
            KIRO_CREW_VERSION: props.kiroCrewVersion,
            KIRO_CLI_VERSION: props.kiroCliVersion,
            KIRO_CLI_SHA256: props.kiroCliSha256,
            KIRO_REGION: props.kiroRegion,
            API_KEY_SECRET_ARN: props.apiKeySecret.secretArn,
            DATA_VOLUME_ID: this.dataVolume.volumeId,
            BOOTSTRAP_STATUS_PARAMETER: this.bootstrapStatusParameter.parameterName,
            LOG_GROUP_NAME: this.logGroup.logGroupName,
            ASG_LOGICAL_ID: groupLogicalId,
            STACK_NAME: stack.stackName,
            AWS_REGION: stack.region,
            CONSTRUCT_ID: this.node.id,
            CONSTRUCT_PATH: this.node.path,
            EXTRA_PACKAGES: (props.extraPackages ?? []).join(" "),
            INSTALLER_SHA256: props.installerSha256,
            BOOTSTRAP_TIMEOUT: String(bootstrapTimeout.toSeconds()),
        };
        const envLines = Object.entries(settings)
            .filter(([, value]) => value !== undefined && value !== "")
            .map(([key, value]) => `${key}=${shellQuote(key, value as string)}`);
        // INSTALLER_SHA256 and EXTRA_PACKAGES are optional: the bootstrap reads an absent name as empty.

        const userData = UserData.forLinux();
        userData.addCommands(
            "set -euo pipefail",
            `mkdir -p ${dirname(ENV_FILE)} ${dirname(SCRIPT_FILE)}`,
            `cat > ${ENV_FILE} <<'KIRO_CREW_ENV'`,
            ...envLines,
            "KIRO_CREW_ENV",
            // EC2 limits user data to 16 KB: the script goes in gzipped and base64-encoded.
            `base64 -d <<'KIRO_CREW_SCRIPT' | gunzip > ${SCRIPT_FILE}`,
            ...encodedScript(),
            "KIRO_CREW_SCRIPT",
            `chmod 0755 ${SCRIPT_FILE}`,
            `${SCRIPT_FILE} bootstrap`,
        );
        return userData;
    }
}

/**
 * The script gzipped and base64-encoded in lines of 76 characters, as committed in
 * `assets/bootstrap.sh.gz.b64` (`projen encode-script` writes it). It is read as it is and never
 * compressed here: compressed bytes differ between zlib builds, and a different user data replaces
 * the instance.
 */
function encodedScript(): string[] {
    return readFileSync(join(__dirname, "assets", "bootstrap.sh.gz.b64"), "utf8")
        .split("\n")
        .filter(Boolean);
}

function dirname(path: string): string {
    return path.slice(0, path.lastIndexOf("/"));
}

/** Quotes a value for the env file, which both bash and systemd read, in single quotes. */
function shellQuote(name: string, value: string): string {
    if (/['\r\n]/.test(value)) {
        throw new Error(`${name} must not contain a single quote or a line break`);
    }
    return `'${value}'`;
}
