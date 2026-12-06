import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Harness, KEY } from "./bootstrap-script";

// The bootstrap's AWS calls run against the AWS Emulator, so a wrong CLI flag, query or tag syntax
// fails here: getting the secret, waiting for and attaching the volume, the tagged snapshot, the
// bootstrap-status parameter and the Connected metric. The emulator does not evaluate IAM: the role's
// permissions are proven by the CH-8 and CH-18 template tests.
//
// The suite needs `aws-emulator` and the AWS CLI on PATH. Without them it is skipped, and says so;
// the real-installers workflow sets EMULATOR_REQUIRED=1 so that a CI run cannot skip it silently.

const emulatorBin = spawnSync("bash", ["-c", "command -v aws-emulator && command -v aws"], { encoding: "utf8" });
const available = emulatorBin.status === 0;
if (!available) {
    const why =
        "aws-emulator or the AWS CLI is not on PATH (install: https://docs.aws.amazon.com/emulator/latest/userguide/)";
    console.warn(`emulator suite SKIPPED: ${why}`);
    if (process.env.EMULATOR_REQUIRED === "1") throw new Error(`EMULATOR_REQUIRED=1, but ${why}`);
}

const DEVICE = "/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_";
const DATA = "/var/lib/kiro-crew-host/data";

describe.skipIf(!available)("the bootstrap's AWS calls against the AWS Emulator", () => {
    let emulator: ChildProcess;
    let emulatorEnv: Record<string, string> = {};
    let h: Harness;
    let volumeId = "";

    /** Runs the real AWS CLI against the emulator, outside the script. */
    const aws = (...args: string[]): string => {
        const r = spawnSync("aws", [...args, "--output", "text"], {
            env: { ...process.env, ...emulatorEnv },
            encoding: "utf8",
        });
        if (r.status !== 0) throw new Error(`aws ${args.join(" ")}: ${r.stderr}`);
        return r.stdout.trim();
    };

    beforeAll(async () => {
        emulator = spawn("aws-emulator", ["-p", "0", "-t", "off"], { stdio: ["ignore", "pipe", "pipe"] });
        const info = await new Promise<{
            endpoint_url: string;
            config_file: string;
            ca_file: string;
            credentials?: string;
        }>((resolve, reject) => {
            let credentials: string | undefined;
            let buffer = "";
            const timer = setTimeout(() => reject(new Error(`the emulator did not start: ${buffer}`)), 30_000);
            emulator.stdout?.on("data", (chunk: Buffer) => {
                buffer += chunk.toString();
                for (const line of buffer.split("\n")) {
                    try {
                        const fields = JSON.parse(line).fields ?? {};
                        if (fields.credentials_file) credentials = fields.credentials_file;
                        if (fields.endpoint_url) {
                            clearTimeout(timer);
                            resolve({ ...fields, credentials });
                        }
                    } catch {
                        // not a JSON line
                    }
                }
            });
            emulator.on("exit", (code) => reject(new Error(`the emulator exited with ${code}: ${buffer}`)));
        });
        for (let i = 0; i < 30; i++) {
            const health = spawnSync("curl", ["-sf", "--cacert", info.ca_file, `${info.endpoint_url}/__admin/health`]);
            if (health.status === 0) break;
            await new Promise((r) => setTimeout(r, 500));
        }
        emulatorEnv = {
            AWS_ENDPOINT_URL: info.endpoint_url,
            AWS_CONFIG_FILE: info.config_file,
            AWS_CA_BUNDLE: info.ca_file,
            AWS_EC2_METADATA_DISABLED: "true",
            AWS_PAGER: "",
            ...(info.credentials ? { AWS_SHARED_CREDENTIALS_FILE: info.credentials } : {}),
        };
        for (const name of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"]) {
            delete process.env[name];
        }
        // Never let the tests reach a real account: the emulator's account is 000000000000.
        expect(aws("sts", "get-caller-identity", "--query", "Account")).toBe("000000000000");

        const secret = aws(
            "secretsmanager",
            "create-secret",
            "--name",
            "kiro-crew/api-key",
            "--secret-string",
            KEY,
            "--query",
            "ARN",
        );
        volumeId = aws(
            "ec2",
            "create-volume",
            "--availability-zone",
            "us-east-1a",
            "--size",
            "8",
            "--query",
            "VolumeId",
        );
        const instance = aws(
            "ec2",
            "run-instances",
            "--image-id",
            "ami-0123456789abcdef0",
            "--instance-type",
            "m7g.xlarge",
            "--query",
            "Instances[0].InstanceId",
        );
        aws("ssm", "put-parameter", "--name", "/Stack/Crew/bootstrap-status", "--type", "String", "--value", "pending");
        aws("logs", "create-log-group", "--log-group-name", "Stack-CrewLogGroup");

        h = new Harness(
            { API_KEY_SECRET_ARN: secret, DATA_VOLUME_ID: volumeId, AWS_REGION: "us-east-1" },
            { passthrough: true },
        );
        Object.assign(h.env, emulatorEnv);
        h.touch("instance-id", instance);
        h.write(h.path(`${DEVICE}${volumeId.replace("-", "")}`), "");
        h.touch("blkid.type", "xfs\n");
    }, 60_000);

    afterAll(() => {
        emulator?.kill();
        const out = process.env.ARTIFACTS;
        const transcript = h ? readFileSync(h.transcript, "utf8") : "";
        if (out) {
            mkdirSync(out, { recursive: true });
            writeFileSync(join(out, "emulator-transcript.txt"), transcript);
        }
        console.info(`emulator transcript (calls and responses):\n${transcript}`);
    });

    const parameter = () =>
        aws("ssm", "get-parameter", "--name", "/Stack/Crew/bootstrap-status", "--query", "Parameter.Value");

    test("it gets the secret, and writes the key where the crew reads it", () => {
        h.touch("mounted/_home_crew_.kiro_crew");
        const r = h.run("write_keys");
        expect(r.status, r.stderr).toBe(0);
        expect(h.read("/var/lib/crew/lease-key")).toBe(`${KEY}\n`);
        expect(h.read("/home/crew/.kiro/crew/.env")).toBe(`KIRO_API_KEY=${KEY}\n`);
    });

    test("it waits for the volume to be released, attaches it to its own instance, and finds it attached on a reboot", () => {
        const mine = readFileSync(join(h.stubs, "instance-id"), "utf8");
        // Another instance holds the volume; it is released two seconds into the wait.
        const other = aws(
            "ec2",
            "run-instances",
            "--image-id",
            "ami-0123456789abcdef0",
            "--instance-type",
            "m7g.xlarge",
            "--query",
            "Instances[0].InstanceId",
        );
        // A new instance is pending for a moment, and a pending instance cannot take a volume.
        aws("ec2", "wait", "instance-running", "--instance-ids", other, mine);
        aws("ec2", "attach-volume", "--volume-id", volumeId, "--instance-id", other, "--device", "/dev/sdf");
        expect(aws("ec2", "describe-volumes", "--volume-ids", volumeId, "--query", "Volumes[0].State")).toBe("in-use");
        const r = h.run(`( sleep 2; aws ec2 detach-volume --volume-id ${volumeId} >/dev/null ) & attach_volume; wait`);
        expect(r.status, r.stderr).toBe(0);
        expect(
            aws("ec2", "describe-volumes", "--volume-ids", volumeId, "--query", "Volumes[0].Attachments[0].InstanceId"),
        ).toBe(mine);
        // A second run (a reboot) finds the volume attached to this instance and does not attach it again.
        const before = readFileSync(h.transcript, "utf8").split("attach-volume").length;
        expect(h.run("attach_volume").status).toBe(0);
        expect(readFileSync(h.transcript, "utf8").split("attach-volume").length).toBe(before);
    }, 60_000);

    test("it creates the tagged snapshot before the read-write mount, from the version file's version", () => {
        h.write(h.path(`${DATA}/kiro-crew-version`), "0.14.1\n");
        const r = h.run("snapshot_if_version_changed " + DEVICE + volumeId.replace("-", ""));
        expect(r.status, r.stderr).toBe(0);
        const tags = aws(
            "ec2",
            "describe-snapshots",
            "--filters",
            `Name=volume-id,Values=${volumeId}`,
            "--query",
            "Snapshots[0].Tags[*].[Key,Value]",
        );
        expect(tags.split("\n").sort()).toEqual(["KiroCrewHost\tStack/Crew", "from\t0.14.1", "to\t0.14.2"]);
    });

    test("it writes the bootstrap-status parameter, with the reason a failure leaves", () => {
        const r = h.run('fail "the Kiro Crew installer exited with status 1"');
        expect(r.status).toBe(1);
        expect(parameter()).toMatch(/^failed: the Kiro Crew installer exited with status 1/);
        h.run('put_status "connected: 0.14.2 2026-12-06T12:00:00Z"');
        expect(parameter()).toBe("connected: 0.14.2 2026-12-06T12:00:00Z");
    });

    test("CH-41 a failure writes <instance id>/failure in the log group, read back with get-log-events", () => {
        const instance = readFileSync(join(h.stubs, "instance-id"), "utf8");
        const r = h.run('fail "the relay refused the lease (HTTP 401): check the key"');
        expect(r.status).toBe(1);
        expect(`${r.stdout}${r.stderr}`).not.toContain("WARNING");
        const streams = aws(
            "logs",
            "describe-log-streams",
            "--log-group-name",
            "Stack-CrewLogGroup",
            "--query",
            "logStreams[*].logStreamName",
        );
        expect(streams.split("\t")).toContain(`${instance}/failure`);
        const messages = aws(
            "logs",
            "get-log-events",
            "--log-group-name",
            "Stack-CrewLogGroup",
            "--log-stream-name",
            `${instance}/failure`,
            "--query",
            "events[*].message",
        );
        expect(messages).toContain("failed: the relay refused the lease (HTTP 401): check the key");
        expect(messages).toContain("last error:");
        expect(messages).not.toContain(KEY);
        // The same text is in the parameter.
        expect(messages.split("\t").at(-1)).toBe(parameter());
        // A second failure on the same boot finds the stream, and adds an event to it.
        expect(h.run('fail "second failure"').status).toBe(1);
        const count = aws(
            "logs",
            "get-log-events",
            "--log-group-name",
            "Stack-CrewLogGroup",
            "--log-stream-name",
            `${instance}/failure`,
            "--query",
            "length(events)",
        );
        expect(Number(count)).toBeGreaterThanOrEqual(2);
    }, 60_000);

    test("it puts the Connected metric under KiroCrewHost with the ConstructId dimension", () => {
        const r = h.run("publish_connected");
        expect(r.status, r.stderr).toBe(0);
        const metrics = aws(
            "cloudwatch",
            "list-metrics",
            "--namespace",
            "KiroCrewHost",
            "--query",
            "Metrics[*].[MetricName,Dimensions[0].Name,Dimensions[0].Value]",
        );
        expect(metrics).toBe("Connected\tConstructId\tCrew");
    });

    test("it reads the SnapshotId of a volume created from a snapshot, and refuses to format it when blank", () => {
        const snapshot = aws(
            "ec2",
            "describe-snapshots",
            "--filters",
            `Name=volume-id,Values=${volumeId}`,
            "--query",
            "Snapshots[0].SnapshotId",
        );
        const restored = aws(
            "ec2",
            "create-volume",
            "--availability-zone",
            "us-east-1a",
            "--snapshot-id",
            snapshot,
            "--query",
            "VolumeId",
        );
        const fresh = aws(
            "ec2",
            "create-volume",
            "--availability-zone",
            "us-east-1a",
            "--size",
            "8",
            "--query",
            "VolumeId",
        );
        let device = 0;
        const read = (id: string) =>
            h.run(
                `DATA_VOLUME_ID=${id}; DEVICE_NAME=/dev/sd${"gh"[device++]}; attach_volume; echo "snapshot=$VOLUME_SNAPSHOT"`,
            );
        h.write(h.path(`${DEVICE}${restored.replace("-", "")}`), "");
        h.write(h.path(`${DEVICE}${fresh.replace("-", "")}`), "");
        expect(read(restored).stdout).toContain(`snapshot=${snapshot}`);
        expect(read(fresh).stdout).toContain("snapshot=\n");
        // A blank read on the restored volume stops the bootstrap instead of running mkfs.
        const r = h.run(
            `DATA_VOLUME_ID=${restored}; VOLUME_SNAPSHOT=${snapshot}; blkid() { return 2; }; format_if_blank /dev/x`,
        );
        expect(r.status).toBe(1);
        expect(parameter()).toContain(`was created from snapshot ${snapshot}`);
    }, 60_000);

    test("a refusal: a volume that does not exist stops the attach with the reason in the status parameter", () => {
        const r = h.run("DATA_VOLUME_ID=vol-0123456789abcdef0; attach_volume");
        expect(r.status).toBe(1);
        expect(parameter()).toContain("could not describe volume vol-0123456789abcdef0");
        const text = readFileSync(h.transcript, "utf8");
        // The emulator answers InvalidParameterValue for an id it did not issue; AWS answers InvalidVolume.NotFound.
        expect(text).toMatch(/InvalidParameterValue|InvalidVolume\.NotFound/);
    });
});
