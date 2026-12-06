import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { App, Duration, Size, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { InstanceArchitecture, InstanceType, SubnetType, Vpc } from "aws-cdk-lib/aws-ec2";
import { ManagedPolicy } from "aws-cdk-lib/aws-iam";
import { Key } from "aws-cdk-lib/aws-kms";
import { RetentionDays } from "aws-cdk-lib/aws-logs";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { describe, expect, test } from "vitest";
import { KiroRegion, SharedKiroCrewHost, type SharedKiroCrewHostProps } from "../src";

const ENV = { account: "123456789012", region: "eu-north-1" };
const AMI = "ami-0123456789abcdef0";

type Statement = {
    Effect: string;
    Action: string | string[];
    Resource: unknown;
    Condition?: unknown;
};

interface Built {
    app: App;
    stack: Stack;
    host: SharedKiroCrewHost;
    template: Template;
}

function build(
    overrides: Partial<SharedKiroCrewHostProps> = {},
    options: { context?: Record<string, unknown>; secret?: "name" | "key" } = {},
): Built {
    const app = new App({ context: options.context });
    const stack = new Stack(app, "Stack", { env: ENV });
    const vpc = Vpc.fromVpcAttributes(stack, "Vpc", {
        vpcId: "vpc-0123456789abcdef0",
        availabilityZones: ["eu-north-1a", "eu-north-1b"],
        privateSubnetIds: ["subnet-a", "subnet-b"],
        privateSubnetRouteTableIds: ["rtb-a", "rtb-b"],
        publicSubnetIds: ["subnet-pa", "subnet-pb"],
        publicSubnetRouteTableIds: ["rtb-pa", "rtb-pb"],
    });
    const apiKeySecret =
        options.secret === "key"
            ? new Secret(stack, "Key", { encryptionKey: new Key(stack, "SecretKey") })
            : Secret.fromSecretNameV2(stack, "Key", "kiro-crew/api-key");
    const host = new SharedKiroCrewHost(stack, "Crew", {
        vpc,
        vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS, availabilityZones: ["eu-north-1a"] },
        apiKeySecret,
        kiroRegion: KiroRegion.EU_CENTRAL_1,
        kiroCrewVersion: "0.16.0",
        kiroCliVersion: "1.2.3",
        kiroCliSha256: "f".repeat(64),
        machineImageId: AMI,
        ...overrides,
    });
    return { app, stack, host, template: Template.fromStack(stack) };
}

function asArray<T>(value: T | T[]): T[] {
    return Array.isArray(value) ? value : [value];
}

/** Every statement of every inline policy in the template: the instance role's. */
function roleStatements(template: Template): Statement[] {
    return Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
        (policy) => policy.Properties.PolicyDocument.Statement as Statement[],
    );
}

/** The statements of the boundary the construct creates. */
function boundaryStatements(template: Template): Statement[] {
    const policies = Object.values(template.findResources("AWS::IAM::ManagedPolicy"));
    expect(policies).toHaveLength(1);
    return policies[0].Properties.PolicyDocument.Statement as Statement[];
}

function actionsOf(statements: Statement[]): string[] {
    return statements.flatMap((statement) => asArray(statement.Action)).sort();
}

/** The one statement that allows `action`, whose action list is exactly `actions`. */
function statementFor(statements: Statement[], ...actions: string[]): Statement {
    const found = statements.filter(
        (statement) => asArray(statement.Action).slice().sort().join() === [...actions].sort().join(),
    );
    expect(found, `a statement for ${actions.join(", ")}`).toHaveLength(1);
    return found[0];
}

const text = (value: unknown): string => JSON.stringify(value);

/** A template value as the text it renders to, with every reference shown as its logical id. */
function render(value: unknown): string {
    if (typeof value === "string") return value;
    const object = value as { "Fn::Join"?: [string, unknown[]]; Ref?: string; "Fn::GetAtt"?: string[] };
    if (object["Fn::Join"]) return object["Fn::Join"][1].map(render).join(object["Fn::Join"][0]);
    if (object.Ref) return `\${${object.Ref}}`;
    if (object["Fn::GetAtt"]) return `\${${object["Fn::GetAtt"].join(".")}}`;
    return JSON.stringify(value);
}

// The actions AmazonSSMManagedInstanceCore allows, which the boundary repeats.
const SSM_CORE_ACTIONS = actionsOf([
    {
        Effect: "Allow",
        Resource: "*",
        Action: [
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
        ],
    },
]);

describe("the requirements", () => {
    test("CH-1 the group has minimum, maximum and desired capacity 1 in exactly one Availability Zone", () => {
        const { template } = build();
        template.hasResourceProperties("AWS::AutoScaling::AutoScalingGroup", {
            MinSize: "1",
            MaxSize: "1",
            DesiredCapacity: "1",
            VPCZoneIdentifier: ["subnet-a"],
        });
        template.resourceCountIs("AWS::AutoScaling::AutoScalingGroup", 1);
        template.hasResourceProperties("AWS::EC2::Volume", { AvailabilityZone: "eu-north-1a" });
    });

    test("CH-2 the group updates by rolling update with no instance kept in service and five processes suspended", () => {
        const { template } = build();
        template.hasResource("AWS::AutoScaling::AutoScalingGroup", {
            UpdatePolicy: {
                AutoScalingRollingUpdate: {
                    MinInstancesInService: 0,
                    MaxBatchSize: 1,
                    WaitOnResourceSignals: true,
                    PauseTime: "PT30M",
                    SuspendProcesses: [
                        "HealthCheck",
                        "ReplaceUnhealthy",
                        "AZRebalance",
                        "AlarmNotification",
                        "ScheduledActions",
                    ],
                },
            },
        });
        template.hasResourceProperties("AWS::AutoScaling::AutoScalingGroup", {
            MetricsCollection: [{ Granularity: "1Minute", Metrics: ["GroupInServiceInstances"] }],
        });
    });

    test("CH-3 creation and update wait for one success signal within bootstrapTimeout", () => {
        const { template } = build({ bootstrapTimeout: Duration.minutes(45) });
        template.hasResource("AWS::AutoScaling::AutoScalingGroup", {
            CreationPolicy: { ResourceSignal: { Count: 1, Timeout: "PT45M" } },
            UpdatePolicy: { AutoScalingRollingUpdate: { PauseTime: "PT45M", WaitOnResourceSignals: true } },
        });
    });

    test("CH-41 the log group is retained when the stack is deleted or its create rolls back", () => {
        const { template } = build();
        template.hasResource("AWS::Logs::LogGroup", { DeletionPolicy: "Retain", UpdateReplacePolicy: "Retain" });
        template.resourceCountIs("AWS::Logs::LogGroup", 1);
    });

    test("CH-41 the role and its boundary may write streams in the log group, <instance id>/failure included", () => {
        const { template } = build();
        // The group's Arn attribute ends in `:*`, so it covers every stream in the group.
        const [logGroupId] = Object.keys(template.findResources("AWS::Logs::LogGroup"));
        for (const type of ["AWS::IAM::Policy", "AWS::IAM::ManagedPolicy"]) {
            const statements = Object.values(template.findResources(type)).flatMap((r) => {
                const document = r.Properties.PolicyDocument as { Statement: Statement[] };
                return document.Statement;
            });
            const logs = statements.filter((st) => [st.Action].flat().includes("logs:PutLogEvents"));
            expect(logs, type).toHaveLength(1);
            expect([logs[0].Action].flat().sort(), type).toEqual(["logs:CreateLogStream", "logs:PutLogEvents"]);
            expect(logs[0].Resource, type).toEqual({ "Fn::GetAtt": [logGroupId, "Arn"] });
        }
    });

    test("CH-6 the data volume is encrypted gp3 in the group's zone, retained, tagged and never attached by CloudFormation", () => {
        const { template, host } = build({ dataVolumeSize: Size.gibibytes(120) });
        template.hasResource("AWS::EC2::Volume", {
            DeletionPolicy: "Retain",
            UpdateReplacePolicy: "Retain",
            Properties: {
                AvailabilityZone: "eu-north-1a",
                Encrypted: true,
                Size: 120,
                VolumeType: "gp3",
                Tags: Match.arrayWith([{ Key: "KiroCrewHost", Value: host.node.path }]),
            },
        });
        template.resourceCountIs("AWS::EC2::VolumeAttachment", 0);
    });

    test("CH-8 the instance role holds exactly the permissions of the design's table", () => {
        const { template } = build();
        const statements = roleStatements(template);

        expect(statements.every((statement) => statement.Effect === "Allow")).toBe(true);
        expect(actionsOf(statements)).toEqual(
            [
                "ec2:AttachVolume",
                "ec2:AttachVolume",
                "ec2:CreateSnapshot",
                "ec2:CreateTags",
                "ec2:DescribeVolumes",
                "cloudformation:SignalResource",
                "secretsmanager:GetSecretValue",
                "secretsmanager:DescribeSecret",
                "ssm:PutParameter",
                "cloudwatch:PutMetricData",
                "logs:CreateLogStream",
                "logs:PutLogEvents",
            ].sort(),
        );
        expect(statements).toHaveLength(10);

        const attach = statements.filter((statement) => asArray(statement.Action).includes("ec2:AttachVolume"));
        const onVolume = attach.find((statement) => !statement.Condition);
        const onInstances = attach.find((statement) => statement.Condition);
        expect(text(onVolume?.Resource)).toMatch(/:volume\/.*DataVolume/);
        expect(text(onInstances?.Resource)).toContain(":instance/*");
        expect(onInstances?.Condition).toEqual({ StringEquals: { "aws:ResourceTag/KiroCrewHost": "Stack/Crew" } });

        const snapshot = statementFor(statements, "ec2:CreateSnapshot");
        const snapshotResources = asArray(snapshot.Resource);
        expect(snapshotResources).toHaveLength(2);
        expect(text(snapshotResources[0])).toMatch(/:volume\/.*DataVolume/);
        expect(text(snapshotResources[1])).toContain("::snapshot/*");

        const tags = statementFor(statements, "ec2:CreateTags");
        expect(text(tags.Resource)).toContain("::snapshot/*");
        expect(tags.Condition).toEqual({ StringEquals: { "ec2:CreateAction": "CreateSnapshot" } });

        expect(statementFor(statements, "ec2:DescribeVolumes")).toMatchObject({ Resource: "*" });

        // The creation policy's signal: cfn-signal runs with the role's credentials, on this stack only.
        expect(statementFor(statements, "cloudformation:SignalResource")).toMatchObject({
            Resource: { Ref: "AWS::StackId" },
        });

        const metrics = statementFor(statements, "cloudwatch:PutMetricData");
        expect(metrics).toMatchObject({
            Resource: "*",
            Condition: { StringEquals: { "cloudwatch:namespace": "KiroCrewHost" } },
        });

        expect(text(statementFor(statements, "ssm:PutParameter").Resource)).toContain("BootstrapStatus");
        expect(text(statementFor(statements, "logs:CreateLogStream", "logs:PutLogEvents").Resource)).toContain(
            "LogGroup",
        );
    });

    test("CH-17 the instance role reads only the given secret", () => {
        const { template } = build();
        const statements = roleStatements(template);
        const secretStatement = statementFor(
            statements,
            "secretsmanager:GetSecretValue",
            "secretsmanager:DescribeSecret",
        );
        expect(text(secretStatement.Resource)).toContain("secret:kiro-crew/api-key-??????");
        expect(actionsOf(statements).filter((action) => action.startsWith("secretsmanager:"))).toEqual([
            "secretsmanager:DescribeSecret",
            "secretsmanager:GetSecretValue",
        ]);
        expect(actionsOf(statements)).not.toContain("kms:Decrypt");
    });

    test("CH-18 the role carries the boundary the construct creates, which allows exactly what the role needs", () => {
        const { template, host } = build();
        const boundary = boundaryStatements(template);
        const role = roleStatements(template);

        template.hasResourceProperties("AWS::IAM::Role", {
            PermissionsBoundary: { Ref: Match.stringLikeRegexp("PermissionsBoundary") },
        });
        expect(host.permissionsBoundary).toBeDefined();
        expect(boundary.every((statement) => statement.Effect === "Allow")).toBe(true);

        // Every statement the role holds is in the boundary as it is, and nothing else is in it
        // but what AmazonSSMManagedInstanceCore allows.
        for (const statement of role) {
            expect(boundary).toContainEqual(statement);
        }
        const extra = boundary.filter((statement) => !role.some((own) => text(own) === text(statement)));
        expect(actionsOf(extra)).toEqual(SSM_CORE_ACTIONS);
        expect(actionsOf(boundary)).toEqual([...actionsOf(role), ...SSM_CORE_ACTIONS].sort());
        template.hasResourceProperties("AWS::IAM::Role", {
            ManagedPolicyArns: [Match.objectLike({ "Fn::Join": Match.anyValue() })],
        });
    });

    test("CH-19 the security group has no inbound rules and allows all outbound traffic", () => {
        const { template } = build();
        const groups = Object.values(template.findResources("AWS::EC2::SecurityGroup"));
        expect(groups).toHaveLength(1);
        expect(groups[0].Properties.SecurityGroupIngress).toBeUndefined();
        expect(groups[0].Properties.SecurityGroupEgress).toEqual([
            { CidrIp: "0.0.0.0/0", Description: "Allow all outbound traffic by default", IpProtocol: "-1" },
        ]);
        template.resourceCountIs("AWS::EC2::SecurityGroupIngress", 0);
    });

    test("CH-20 the instance requires IMDSv2 with a hop limit of 1", () => {
        const { template } = build();
        template.hasResourceProperties("AWS::EC2::LaunchTemplate", {
            LaunchTemplateData: {
                MetadataOptions: { HttpTokens: "required", HttpPutResponseHopLimit: 1 },
            },
        });
    });

    test("CH-24 the stack outputs the group, the volume, the log group, the status parameter and a Session Manager command", () => {
        const { template } = build();
        const outputs = template.toJSON().Outputs as Record<string, { Value: unknown }>;
        const byName = (name: string) => text(Object.entries(outputs).find(([key]) => key.includes(name))?.[1].Value);

        expect(Object.keys(outputs)).toHaveLength(5);
        expect(byName("GroupName")).toContain("CrewGroup");
        expect(byName("DataVolumeId")).toContain("CrewDataVolume");
        expect(byName("LogGroupName")).toContain("CrewLogGroup");
        expect(byName("BootstrapStatusParameterName")).toContain("CrewBootstrapStatus");
        const command = byName("SessionManagerCommand");
        expect(command).toContain("aws ssm start-session");
        expect(command).toContain("aws autoscaling describe-auto-scaling-groups");
        expect(command).toContain("--auto-scaling-group-names");
        expect(command).not.toMatch(/i-[0-9a-f]{8}/);
    });

    test("CH-25 two synths of the same app give the same image id", () => {
        const probe = build({ machineImageId: undefined });
        const missing = probe.app.synth().manifest.missing ?? [];
        expect(missing).toHaveLength(1);
        expect(missing[0].provider).toBe("ssm");
        expect(missing[0].props).toMatchObject({ parameterName: expect.stringContaining("al2023-ami-kernel") });
        expect(missing[0].props).toMatchObject({ parameterName: expect.stringContaining("arm64") });

        const context = { [missing[0].key]: AMI };
        const imageIds = [0, 1].map(
            () =>
                Object.values(
                    build({ machineImageId: undefined }, { context }).template.findResources(
                        "AWS::EC2::LaunchTemplate",
                    ),
                )[0].Properties.LaunchTemplateData.ImageId,
        );
        expect(imageIds).toEqual([AMI, AMI]);
    });

    test("CH-26 the public API compiles with jsii", () => {
        const assembly = join(__dirname, "..", ".jsii");
        if (!existsSync(assembly)) {
            // The jsii build writes the assembly; `projen build` compiles before it tests.
            return;
        }
        const { types } = JSON.parse(readFileSync(assembly, "utf8")) as { types: Record<string, { kind: string }> };
        const name = (type: string) => `@nikovirtala/cdk-shared-kiro-crew-host.${type}`;
        expect(types[name("SharedKiroCrewHost")]?.kind).toBe("class");
        expect(types[name("SharedKiroCrewHostProps")]?.kind).toBe("interface");
        expect(types[name("KiroRegion")]?.kind).toBe("enum");
    });

    test("CH-33 two alarms watch the Connected metric and the instances in service, and are exposed", () => {
        const { template, host } = build();
        template.hasResourceProperties("AWS::CloudWatch::Alarm", {
            Namespace: "KiroCrewHost",
            MetricName: "Connected",
            Dimensions: [{ Name: "ConstructId", Value: "Crew" }],
            Statistic: "Minimum",
            Period: 60,
            EvaluationPeriods: 5,
            DatapointsToAlarm: 5,
            Threshold: 1,
            ComparisonOperator: "LessThanThreshold",
            TreatMissingData: "breaching",
        });
        template.hasResourceProperties("AWS::CloudWatch::Alarm", {
            Namespace: "AWS/AutoScaling",
            MetricName: "GroupInServiceInstances",
            Dimensions: [{ Name: "AutoScalingGroupName", Value: { Ref: Match.stringLikeRegexp("CrewGroup") } }],
            Statistic: "Minimum",
            Period: 60,
            Threshold: 1,
            ComparisonOperator: "LessThanThreshold",
        });
        template.resourceCountIs("AWS::CloudWatch::Alarm", 2);
        expect(host.connectedAlarm.alarmArn).toBeDefined();
        expect(host.noInstanceAlarm.alarmArn).toBeDefined();
    });

    test("CH-34 a bootstrapTimeout above 60 minutes is refused", () => {
        expect(() => build({ bootstrapTimeout: Duration.minutes(61) })).toThrow(/bootstrapTimeout.*60 minutes/);
        expect(() => build({ bootstrapTimeout: Duration.minutes(60) })).not.toThrow();
    });
});

describe("a customer managed key on the secret", () => {
    const decrypt = (region: string, key: unknown) => ({
        Effect: "Allow",
        Action: "kms:Decrypt",
        Resource: key,
        Condition: { StringEquals: { "kms:ViaService": `secretsmanager.${region}.amazonaws.com` } },
    });

    test("a key of the app is decrypted with only through Secrets Manager, by the role and the boundary", () => {
        const { template } = build({}, { secret: "key" });
        const role = roleStatements(template);
        const grant = statementFor(role, "kms:Decrypt");
        expect(grant.Condition).toEqual({
            StringEquals: { "kms:ViaService": "secretsmanager.eu-north-1.amazonaws.com" },
        });
        expect(text(grant.Resource)).toContain("SecretKey");
        expect(boundaryStatements(template)).toContainEqual(grant);
        expect(
            text(statementFor(role, "secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret").Resource),
        ).toContain('"Ref":"Key');
        // The key's policy does not name the role, which is what keeps the template free of a cycle.
        const [key] = Object.values(template.findResources("AWS::KMS::Key"));
        expect(text(key.Properties.KeyPolicy)).not.toContain("CrewRole");
    });

    test("an imported key is allowed to the role and the boundary the same way", () => {
        const keyArn = "arn:aws:kms:eu-north-1:123456789012:key/11111111-2222-3333-4444-555555555555";
        const app = new App();
        const stack = new Stack(app, "Stack", { env: ENV });
        const secret = Secret.fromSecretAttributes(stack, "Imported", {
            secretCompleteArn: "arn:aws:secretsmanager:eu-north-1:123456789012:secret:kiro-crew/api-key-AbCdEf",
            encryptionKey: Key.fromKeyArn(stack, "ImportedKey", keyArn),
        });
        const vpc = Vpc.fromVpcAttributes(stack, "Vpc", {
            vpcId: "vpc-0123456789abcdef0",
            availabilityZones: ["eu-north-1a"],
            privateSubnetIds: ["subnet-a"],
            privateSubnetRouteTableIds: ["rtb-a"],
        });
        new SharedKiroCrewHost(stack, "Crew", {
            vpc,
            vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
            apiKeySecret: secret,
            kiroRegion: KiroRegion.US_EAST_1,
            kiroCrewVersion: "0.16.0",
            kiroCliVersion: "1.2.3",
            kiroCliSha256: "f".repeat(64),
            machineImageId: AMI,
        });
        const template = Template.fromStack(stack);
        expect(roleStatements(template)).toContainEqual(decrypt("eu-north-1", keyArn));
        expect(boundaryStatements(template)).toContainEqual(decrypt("eu-north-1", keyArn));
        const secretStatement = statementFor(
            roleStatements(template),
            "secretsmanager:GetSecretValue",
            "secretsmanager:DescribeSecret",
        );
        expect(secretStatement.Resource).toBe(
            "arn:aws:secretsmanager:eu-north-1:123456789012:secret:kiro-crew/api-key-AbCdEf",
        );
    });
});

describe("refusals", () => {
    test("a subnet selection that resolves to more than one subnet is refused", () => {
        expect(() => build({ vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS } })).toThrow(
            /vpcSubnets must select exactly one subnet.*selects 2/,
        );
    });

    test("a subnet selection that resolves to no subnet is refused", () => {
        expect(() =>
            build({ vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS, availabilityZones: ["eu-north-1c"] } }),
        ).toThrow(/vpcSubnets/);
        expect(() => build({ vpcSubnets: { subnetType: SubnetType.PRIVATE_ISOLATED } })).toThrow(/vpcSubnets/);
    });

    test("an instance type whose architecture differs from architecture is refused", () => {
        expect(() => build({ architecture: InstanceArchitecture.X86_64 })).toThrow(/instanceType.*architecture/);
        expect(() => build({ instanceType: new InstanceType("m7i.xlarge") })).toThrow(/instanceType.*architecture/);
        expect(() =>
            build({ instanceType: new InstanceType("m7i.xlarge"), architecture: InstanceArchitecture.X86_64 }),
        ).not.toThrow();
    });

    test("a kiroCliSha256 that is not 64 lowercase hex characters is refused, naming the property", () => {
        for (const bad of ["", "abc", "F".repeat(64), "g".repeat(64), "f".repeat(63), "f".repeat(65)]) {
            expect(() => build({ kiroCliSha256: bad }), bad).toThrow(/kiroCliSha256 must be 64 lowercase hex/);
        }
    });

    test("an installerSha256 that is not 64 lowercase hex characters is refused, naming the property", () => {
        for (const bad of ["abc123", "A".repeat(64), "f".repeat(63)]) {
            expect(() => build({ installerSha256: bad }), bad).toThrow(/installerSha256 must be 64 lowercase hex/);
        }
        expect(() => build({ installerSha256: "a".repeat(64) })).not.toThrow();
    });

    test("a kiroCrewVersion or kiroCliVersion that is not X.Y.Z is refused, naming the property", () => {
        for (const bad of ["", "0.16", "v0.16.0", "0.16.0-rc.1", "latest", "0.16.0 "]) {
            expect(() => build({ kiroCrewVersion: bad }), bad).toThrow(/kiroCrewVersion must be a version/);
            expect(() => build({ kiroCliVersion: bad }), bad).toThrow(/kiroCliVersion must be a version/);
        }
    });

    test("an extra package name that is not a package name is refused", () => {
        expect(() => build({ extraPackages: ["git; rm -rf /"] })).toThrow(/extraPackages/);
    });
});

describe("the properties", () => {
    test("the defaults", () => {
        const { template } = build();
        template.hasResourceProperties("AWS::EC2::LaunchTemplate", {
            LaunchTemplateData: {
                InstanceType: "m7g.xlarge",
                ImageId: AMI,
                BlockDeviceMappings: [
                    {
                        DeviceName: "/dev/xvda",
                        Ebs: { VolumeSize: 30, VolumeType: "gp3", Encrypted: true, DeleteOnTermination: true },
                    },
                ],
            },
        });
        template.hasResourceProperties("AWS::EC2::Volume", { Size: 50, VolumeType: "gp3", Encrypted: true });
        template.hasResourceProperties("AWS::Logs::LogGroup", { RetentionInDays: 30 });
        template.hasResource("AWS::AutoScaling::AutoScalingGroup", {
            CreationPolicy: { ResourceSignal: { Count: 1, Timeout: "PT30M" } },
        });
        const data = Object.values(template.findResources("AWS::EC2::LaunchTemplate"))[0].Properties.LaunchTemplateData;
        expect(data.NetworkInterfaces).toEqual([
            {
                AssociatePublicIpAddress: false,
                DeviceIndex: 0,
                Groups: [{ "Fn::GetAtt": [expect.stringContaining("CrewSecurityGroup"), "GroupId"] }],
            },
        ]);
        template.hasResourceProperties("AWS::SSM::Parameter", {
            Name: "/Stack/Crew/bootstrap-status",
            Type: "String",
            Value: "pending",
        });
    });

    test("without machineImageId the image is the cached Amazon Linux 2023 lookup for the architecture", () => {
        const { template } = build({ machineImageId: undefined });
        const imageId = Object.values(template.findResources("AWS::EC2::LaunchTemplate"))[0].Properties
            .LaunchTemplateData.ImageId as string;
        expect(imageId).toContain("dummy-value-for-");
        expect(imageId).toContain("arm64");
        const x86 = build({
            machineImageId: undefined,
            architecture: InstanceArchitecture.X86_64,
            instanceType: new InstanceType("m7i.xlarge"),
        });
        expect(
            Object.values(x86.template.findResources("AWS::EC2::LaunchTemplate"))[0].Properties.LaunchTemplateData
                .ImageId,
        ).toContain("x86_64");
    });

    test("machineImageId is the launched image", () => {
        const { template } = build({ machineImageId: "ami-0fedcba9876543210" });
        template.hasResourceProperties("AWS::EC2::LaunchTemplate", {
            LaunchTemplateData: { ImageId: "ami-0fedcba9876543210" },
        });
    });

    test("a given permissionsBoundary is the role's boundary and no boundary is created", () => {
        const app = new App();
        const stack = new Stack(app, "Stack", { env: ENV });
        const boundary = ManagedPolicy.fromManagedPolicyArn(
            stack,
            "Boundary",
            "arn:aws:iam::123456789012:policy/team-boundary",
        );
        const { template } = build({ permissionsBoundary: boundary });
        template.hasResourceProperties("AWS::IAM::Role", {
            PermissionsBoundary: "arn:aws:iam::123456789012:policy/team-boundary",
        });
        template.resourceCountIs("AWS::IAM::ManagedPolicy", 0);
    });

    test("logRetention, dataVolumeSize and associatePublicIpAddress are applied", () => {
        const { template } = build({
            logRetention: RetentionDays.ONE_YEAR,
            dataVolumeSize: Size.gibibytes(200),
            associatePublicIpAddress: true,
            instanceType: new InstanceType("t4g.xlarge"),
        });
        template.hasResourceProperties("AWS::Logs::LogGroup", { RetentionInDays: 365 });
        template.hasResourceProperties("AWS::EC2::Volume", { Size: 200 });
        const data = Object.values(template.findResources("AWS::EC2::LaunchTemplate"))[0].Properties.LaunchTemplateData;
        expect(data.InstanceType).toBe("t4g.xlarge");
        expect(data.NetworkInterfaces).toEqual([
            expect.objectContaining({ AssociatePublicIpAddress: true, DeviceIndex: 0 }),
        ]);
        // The security group is set once: on the interface, not beside it.
        expect(data.SecurityGroupIds).toBeUndefined();
    });

    test("the instance carries the tag the role's AttachVolume condition reads", () => {
        const { template, host } = build();
        template.hasResourceProperties("AWS::AutoScaling::AutoScalingGroup", {
            Tags: Match.arrayWith([{ Key: "KiroCrewHost", PropagateAtLaunch: true, Value: host.node.path }]),
        });
    });
});

describe("the user data", () => {
    const userData = (template: Template): string => {
        const data = Object.values(template.findResources("AWS::EC2::LaunchTemplate"))[0].Properties.LaunchTemplateData
            .UserData;
        return render(data["Fn::Base64"]);
    };

    /** The script the user data writes to /usr/local/sbin/kiro-crew-host, decoded the way the instance decodes it. */
    const decodedScript = (data: string): string => {
        const match =
            /<<'KIRO_CREW_SCRIPT' \| gunzip > \/usr\/local\/sbin\/kiro-crew-host\n([\s\S]*?)\nKIRO_CREW_SCRIPT\n/.exec(
                data,
            );
        expect(match, "the user data decodes the script with base64 and gunzip").not.toBeNull();
        return gunzipSync(Buffer.from((match as RegExpExecArray)[1].replace(/\s+/g, ""), "base64")).toString("utf8");
    };

    test("writes the settings to one env file, then runs the shipped script", () => {
        const { template } = build({
            extraPackages: ["git", "jq"],
            installerSha256: "a".repeat(64),
            bootstrapTimeout: Duration.minutes(40),
        });
        const data = userData(template);
        for (const name of [
            "KIRO_CREW_VERSION='0.16.0'",
            "KIRO_CLI_VERSION='1.2.3'",
            `KIRO_CLI_SHA256='${"f".repeat(64)}'`,
            "KIRO_REGION='eu-central-1'",
            "API_KEY_SECRET_ARN=",
            "DATA_VOLUME_ID=",
            "BOOTSTRAP_STATUS_PARAMETER=",
            "LOG_GROUP_NAME=",
            "ASG_LOGICAL_ID=",
            "STACK_NAME=",
            "CONSTRUCT_ID='Crew'",
            "CONSTRUCT_PATH='Stack/Crew'",
            "EXTRA_PACKAGES='git jq'",
            `INSTALLER_SHA256='${"a".repeat(64)}'`,
            "BOOTSTRAP_TIMEOUT='2400'",
        ]) {
            expect(data, name).toContain(name);
        }
        expect(data).toContain("cat > /etc/kiro-crew-host/env <<'KIRO_CREW_ENV'");
        expect(data.trimEnd().endsWith("/usr/local/sbin/kiro-crew-host bootstrap")).toBe(true);
    });

    test("the committed encoded script is the shipped src/assets/bootstrap.sh, byte for byte", () => {
        const dir = join(__dirname, "..", "src", "assets");
        const shipped = readFileSync(join(dir, "bootstrap.sh"), "utf8");
        const encoded = readFileSync(join(dir, "bootstrap.sh.gz.b64"), "utf8");
        const decoded = gunzipSync(Buffer.from(encoded.replace(/\s+/g, ""), "base64")).toString("utf8");
        expect(
            decoded === shipped,
            "src/assets/bootstrap.sh.gz.b64 is out of date: run `pnpm exec projen encode-script` and commit it",
        ).toBe(true);
        for (const line of encoded.trimEnd().split("\n").slice(0, -1)) expect(line).toHaveLength(76);
    });

    test("the script the user data writes is the shipped src/assets/bootstrap.sh", () => {
        const shipped = readFileSync(join(__dirname, "..", "src", "assets", "bootstrap.sh"), "utf8");
        expect(decodedScript(userData(build().template))).toBe(shipped);
    });

    test("the user data carries the committed encoding verbatim, so it never depends on the synthesizing machine's zlib", () => {
        const encoded = readFileSync(join(__dirname, "..", "src", "assets", "bootstrap.sh.gz.b64"), "utf8");
        expect(userData(build().template)).toContain(`\n${encoded.trimEnd()}\nKIRO_CREW_SCRIPT\n`);
    });
    test("KIRO_CLI_SHA256 is in the env file", () => {
        expect(userData(build({ kiroCliSha256: "0123456789abcdef".repeat(4) }).template)).toContain(
            `KIRO_CLI_SHA256='${"0123456789abcdef".repeat(4)}'`,
        );
    });

    test("stays under EC2's 16 KB limit with long values", () => {
        const { template } = build({
            extraPackages: Array.from({ length: 20 }, (_, i) => `a-long-package-name-${i}`),
            installerSha256: "a".repeat(64),
        });
        const size = Buffer.byteLength(userData(template), "utf8");
        expect(size).toBeLessThan(16 * 1024);
        // Written to the PR's evidence: the decoded user data's size.
        console.info(`decoded user data: ${size} bytes of ${16 * 1024}`);
    });

    test("two synths give byte-identical user data", () => {
        const first = userData(build().template);
        const second = userData(build().template);
        expect(second).toBe(first);
    });

    test("the gzip header carries no time and the Unix operating system byte, so it does not depend on the platform", () => {
        const data = userData(build().template);
        const payload = /\n([A-Za-z0-9+/=\n]+)\nKIRO_CREW_SCRIPT/.exec(data)?.[1] ?? "";
        const header = Buffer.from(payload.replace(/\s+/g, ""), "base64").subarray(0, 10);
        expect([...header.subarray(4, 8)]).toEqual([0, 0, 0, 0]);
        expect(header[9]).toBe(3);
    });

    test("leaves INSTALLER_SHA256 out when it is not set", () => {
        expect(userData(build().template)).not.toContain("INSTALLER_SHA256");
    });

    test("names the group's own logical id, which cfn-signal signals", () => {
        const { template } = build();
        const [groupId] = Object.keys(template.findResources("AWS::AutoScaling::AutoScalingGroup"));
        expect(userData(template)).toContain(`ASG_LOGICAL_ID='${groupId}'`);
    });
});
