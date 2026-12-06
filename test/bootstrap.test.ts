import { chmodSync, readFileSync, statSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ARCH, Harness, KEY, SCRIPT, SETTINGS, STATUS, sha256 } from "./bootstrap-script";

// These tests source the shipped script with `aws`, `kirocrew`, `curl`, `systemctl`, `mount`, `blkid`,
// `mkfs`, `dnf`, `iptables` and `cfn-signal` stubbed on PATH, under a root prefix. Each requirement the
// script implements has a test named after its id.

const DEVICE = "/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_vol0123456789abcdef0";
const DATA = "/var/lib/kiro-crew-host/data";
const HOME_DATA = "/home/crew/.kiro/crew";
const INSTALLER_URL = "https://download.crew.kiro.dev/cli.sh";
const KIRO_CLI_URL = `https://prod.download.cli.kiro.dev/stable/3.8.2/kirocli-${ARCH}-linux-musl.zip`;
const MISE_ASSET = ARCH === "aarch64" ? "arm64" : "x64";
const MISE_URL = `https://github.com/jdx/mise/releases/download/v2026.12.4/mise-v2026.12.4-linux-${MISE_ASSET}`;
const EX1 =
    "the Crew API key secret kiro-crew/api-key is empty: create a key on the crew's Other hosts tab in AWS Console → Kiro → Shared Crew and put it in the secret";

const mounted = (h: Harness, path: string) => h.touch(`mounted/${path.replaceAll("/", "_")}`);
const volumeReady = (h: Harness, fs = "xfs") => {
    h.write(h.path(DEVICE), "");
    if (fs) h.touch("blkid.type", `${fs}\n`);
};
const reads = (h: Harness) => h.called("api/tunnel/status").length;
const epoch = () => Math.floor(Date.now() / 1000);

describe("the script", () => {
    test("is a bash script with the subcommands later tasks call", () => {
        const text = readFileSync(SCRIPT, "utf8");
        expect(text.startsWith("#!/bin/bash\n")).toBe(true);
        for (const word of ["bootstrap", "run", "write-keys", "publish-connected", "block-imds"]) {
            expect(text, word).toMatch(new RegExp(`\\n    ${word}\\)`));
        }
        expect(new Harness().run("true").status).toBe(0);
    });

    test("bootstrap installs a systemd one-shot that runs `run`, and starts it without waiting", () => {
        const h = new Harness();
        const r = h.run("bootstrap");
        expect(r.status).toBe(0);
        const unit = h.read("/etc/systemd/system/kiro-crew-host-bootstrap.service");
        expect(unit).toContain("Type=oneshot");
        expect(unit).toContain("ExecStart=/usr/local/sbin/kiro-crew-host run");
        expect(unit).toContain("WantedBy=multi-user.target");
        expect(h.called("systemctl enable kiro-crew-host-bootstrap.service")).toHaveLength(1);
        expect(h.called("systemctl start --no-block kiro-crew-host-bootstrap.service")).toHaveLength(1);
    });
});

describe("CH-4 the bootstrap signals success only after the gateway answers and the relay lease is connected", () => {
    test("CH-4 it polls the tunnel status through a token from kirocrew token until it says connected", () => {
        const h = new Harness();
        h.status(STATUS.waiting, STATUS.waiting, STATUS.connected);
        const r = h.run("wait_connected && echo CONNECTED");
        expect(r.stdout).toContain("CONNECTED");
        expect(reads(h)).toBe(3);
        expect(h.callLog().filter((l) => l.startsWith("kirocrew token"))).toHaveLength(3);
        expect(h.called("api/tunnel/status?token=TOKEN123").length).toBe(3);
    });

    test("CH-4 a gateway that does not answer never reaches the success signal, and the failure is signalled", () => {
        const h = new Harness();
        h.touch("gateway-down");
        h.write(h.path("/var/lib/kiro-crew-host/deadline"), String(epoch() + 1));
        const r = h.run("wait_connected");
        expect(r.status).toBe(1);
        expect(h.called("--success true")).toHaveLength(0);
        expect(h.called("--success false")).toHaveLength(1);
        expect(h.value("ssm", "put-parameter")).toContain("ran out of time");
        expect(h.value("ssm", "put-parameter")).toContain("the gateway does not answer on 127.0.0.1:5476");
    });

    test("CH-4 a lease that stays unconnected until the deadline fails with the last status", () => {
        const h = new Harness();
        h.status(STATUS.waiting);
        h.write(h.path("/var/lib/kiro-crew-host/deadline"), String(epoch() + 1));
        const r = h.run("wait_connected");
        expect(r.status).toBe(1);
        expect(h.called("--success true")).toHaveLength(0);
        expect(h.value("ssm", "put-parameter")).toContain("the credential file could not be read");
    });

    test("CH-4 a full run signals success after the status says connected, and not before", () => {
        const h = fullRun();
        const r = runAll(h);
        expect(r.status).toBe(0);
        const lastRead = h
            .callLog()
            .map((l, i) => (l.includes("api/tunnel/status") ? i : -1))
            .filter((i) => i >= 0);
        expect(h.indexOf("--success true")).toBeGreaterThan(Math.max(...lastRead));
        expect(h.read("/var/lib/kiro-crew-host/data/kiro-crew-version")).toBe("0.14.2\n");
        expect(h.value("ssm", "put-parameter")).toMatch(/^connected: 0\.14\.2 \d{4}-\d\d-\d\dT/);
    });
});

describe("CH-5 a failed bootstrap writes the last error and the log tail before it signals failure", () => {
    test("CH-5 the status parameter holds the message, the last error-looking line and the tail, within 4 KB", () => {
        const h = new Harness();
        const lines = [
            ...Array.from({ length: 600 }, (_, i) => `progress line ${i}`),
            "curl: (22) The requested URL returned error: 403",
            ...Array.from({ length: 400 }, (_, i) => `tail line ${i} ${"x".repeat(60)}`),
        ];
        h.write(h.path("/var/log/crew-bootstrap.log"), `${lines.join("\n")}\n`);
        const r = h.run('fail "the Kiro Crew installer exited with status 1"');
        expect(r.status).toBe(1);
        const value = h.value("ssm", "put-parameter");
        expect(value.startsWith("failed: the Kiro Crew installer exited with status 1\n")).toBe(true);
        expect(value).toContain("last error: curl: (22) The requested URL returned error: 403");
        expect(value).toContain("tail line 399");
        expect(Buffer.byteLength(value)).toBeLessThanOrEqual(4096);
        // The parameter is written first, then the failure is signalled for the group.
        const put = h.indexOf("aws ssm put-parameter");
        const signal = h.indexOf("cfn-signal --success false");
        expect(put).toBeGreaterThanOrEqual(0);
        expect(signal).toBeGreaterThan(put);
        const [call] = h.called("cfn-signal");
        expect(call).toContain("--stack Stack --resource CrewGroupASG4B3FA415 --region eu-north-1");
        expect(call).toContain("--reason the Kiro Crew installer exited with status 1");
        expect(h.called("--name /Stack/Crew/bootstrap-status")).toHaveLength(1);
    });

    test("CH-5 the last error is a tool's refusal, not the script's own progress line that says 'refused'", () => {
        // From the first real deploy: mkfs.xfs refused the label, and the metadata rule's progress line was picked.
        const h = new Harness();
        const lines = [
            "2026-12-06T20:55:05Z the crew user (uid 1001) is refused the instance metadata service",
            "2026-12-06T20:55:05Z step log-shipping: done",
            "Invalid value kiro-crew-data for -L option",
            "Usage: mkfs.xfs",
            "/* label */[-L label (maximum 12 characters)]",
            "2026-12-06T20:55:09Z step volume: starting",
        ];
        h.write(h.path("/var/log/crew-bootstrap.log"), `${lines.join("\n")}\n`);
        expect(h.run('fail "could not create a filesystem on /dev/x"').status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("last error: Usage: mkfs.xfs");
    });

    test("CH-5 an unexpected error (the ERR trap) is reported the same way", () => {
        const h = new Harness();
        const r = h.run(`set -Eeuo pipefail; trap 'fail "step failed near line $LINENO: $BASH_COMMAND"' ERR; false`);
        expect(r.status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("step failed near line");
        expect(h.called("cfn-signal --success false")).toHaveLength(1);
    });

    test("CH-5 the failure after the success signal reports but does not signal again", () => {
        const h = new Harness();
        h.write(h.path("/var/lib/kiro-crew-host/signalled"), "");
        h.run('fail "key rotation failed"');
        expect(h.called("aws ssm put-parameter")).toHaveLength(1);
        expect(h.called("cfn-signal")).toHaveLength(0);
    });
});

describe("CH-41 a failed bootstrap writes its reason to its own stream in the log group before it signals failure", () => {
    const LOG_GROUP = "--log-group-name Stack-CrewLogGroup";

    test("CH-41 fail creates <instance id>/failure and puts one event, after the parameter and before the signal", () => {
        const h = new Harness();
        const r = h.run('fail "the Kiro Crew installer exited with status 1"');
        expect(r.status).toBe(1);
        const [create] = h.called("aws logs create-log-stream");
        expect(create).toContain(`--region eu-north-1 ${LOG_GROUP} --log-stream-name i-0abc123/failure`);
        expect(h.called("aws logs put-log-events")).toHaveLength(1);
        expect(h.called("aws logs put-log-events")[0]).toContain(`${LOG_GROUP} --log-stream-name i-0abc123/failure`);
        const put = h.indexOf("aws ssm put-parameter");
        const createAt = h.indexOf("aws logs create-log-stream");
        const putAt = h.indexOf("aws logs put-log-events");
        const signal = h.indexOf("cfn-signal --success false");
        expect(put).toBeGreaterThanOrEqual(0);
        expect(createAt).toBeGreaterThan(put);
        expect(putAt).toBeGreaterThan(createAt);
        expect(signal).toBeGreaterThan(putAt);
    });

    test("CH-41 the event holds the text the parameter gets, with its newlines, quotes and backslashes intact", () => {
        const h = new Harness();
        h.write(h.path("/var/log/crew-bootstrap.log"), 'curl: (22) error "403" for C:\\path\nprogress\n');
        h.run(`m='could not download "cli.sh" from https://x.example/a,b'; fail "$m"`);
        const events = h.events();
        expect(events).toHaveLength(1);
        expect(events[0].message).toBe(h.value("ssm", "put-parameter"));
        expect(events[0].message).toContain('could not download "cli.sh" from https://x.example/a,b');
        expect(events[0].message).toContain("last error: curl: (22)");
        expect(events[0].message.split("\n").length).toBeGreaterThan(3);
        expect(Math.abs(events[0].timestamp - Date.now())).toBeLessThan(60_000);
    });

    test("CH-41 the event never holds the key, though the key file and the .env are written first", () => {
        const h = new Harness();
        mounted(h, HOME_DATA);
        h.aws("secretsmanager", "get-secret-value", `kiro-crew/api-key\t${KEY}`);
        const r = h.run('write_keys; fail "the relay refused the lease"');
        expect(r.status).toBe(1);
        expect(h.read("/var/lib/crew/lease-key")).toContain(KEY);
        expect(h.events()[0].message).toContain("failed: the relay refused the lease");
        expect(JSON.stringify(h.events())).not.toContain(KEY);
        expect(
            h
                .callLog()
                .filter((l) => l.startsWith("aws logs"))
                .join("\n"),
        ).not.toContain(KEY);
    });

    test("CH-41 a stream that exists already is fine: the event is still put, and the signal goes out", () => {
        const h = new Harness();
        h.awsFails("logs", "create-log-stream", 254);
        h.touch(
            "aws/logs_create-log-stream.err",
            "An error occurred (ResourceAlreadyExistsException) when calling the CreateLogStream operation: The specified log stream already exists\n",
        );
        const r = h.run('fail "second failure after a reboot"');
        expect(r.status).toBe(1);
        expect(h.events()[0].message).toContain("failed: second failure after a reboot");
        expect(h.log()).not.toContain("could not create the log stream");
        expect(h.called("cfn-signal --success false")).toHaveLength(1);
    });

    test("CH-41 a failing logs call only warns: the other call is still tried and the signal still goes out", () => {
        for (const op of ["create-log-stream", "put-log-events"]) {
            const h = new Harness();
            h.awsFails("logs", op, 254);
            h.touch(
                "aws/logs_" + op + ".err",
                "An error occurred (AccessDeniedException) when calling the operation\n",
            );
            const r = h.run('fail "the Kiro Crew installer exited with status 1"');
            expect(r.status, op).toBe(1);
            expect(h.called("aws ssm put-parameter"), op).toHaveLength(1);
            expect(h.called("aws logs put-log-events"), op).toHaveLength(1);
            expect(h.called("cfn-signal --success false"), op).toHaveLength(1);
            expect(`${r.stdout}${h.log()}`, op).toContain("WARNING: could not");
        }
    });

    test("CH-41 an unreadable instance id still writes a stream, named from the host and the boot, and the event says so", () => {
        const h = new Harness();
        h.touch("imds-down");
        h.write(h.path("/proc/sys/kernel/random/boot_id"), "0a1b2c3d-1111-2222-3333-444455556666\n");
        const r = h.run('fail "could not read the instance id from the metadata service"');
        expect(r.status).toBe(1);
        const [create] = h.called("aws logs create-log-stream");
        const stream = create.split("--log-stream-name ")[1];
        expect(stream).toMatch(/^.+-0a1b2c3d-1111-2222-3333-444455556666\/failure$/);
        expect(stream).not.toContain("i-0abc123");
        const [event] = h.events();
        expect(event.message).toContain("the instance id could not be read from the metadata service");
        expect(event.message).toContain("failed: could not read the instance id from the metadata service");
        expect(h.called("cfn-signal --success false")).toHaveLength(1);
    });

    test("CH-41 it needs neither the CloudWatch agent nor a package: only aws and the metadata service", () => {
        const h = new Harness();
        h.run('fail "x"');
        const used = h.callLog().map((l) => l.split(" ")[0]);
        expect(used).not.toContain("amazon-cloudwatch-agent-ctl");
        expect(used).not.toContain("dnf");
        expect(h.exists("/opt/aws/amazon-cloudwatch-agent/etc/kiro-crew-host.json")).toBe(false);
    });

    test("CH-41 the failure after the success signal is written to the log group too, without a second signal", () => {
        const h = new Harness();
        h.write(h.path("/var/lib/kiro-crew-host/signalled"), "");
        h.run('fail "key rotation failed"');
        expect(h.events()[0].message).toContain("failed: key rotation failed");
        expect(h.called("cfn-signal")).toHaveLength(0);
    });
});

describe("the deadline", () => {
    test("the deadline is the first start plus BOOTSTRAP_TIMEOUT minus two minutes, kept across reboots", () => {
        const h = new Harness();
        const before = epoch();
        h.run("init_deadline");
        const first = Number(h.read("/var/lib/kiro-crew-host/deadline"));
        expect(first - before).toBeGreaterThanOrEqual(1800 - 120);
        expect(first - before).toBeLessThanOrEqual(1800 - 120 + 5);
        h.run("sleep 1; init_deadline");
        expect(Number(h.read("/var/lib/kiro-crew-host/deadline"))).toBe(first);
    });

    test("a timeout shorter than the margin still leaves a deadline before it", () => {
        const h = new Harness({ BOOTSTRAP_TIMEOUT: "200" });
        const before = epoch();
        h.run("init_deadline");
        expect(Number(h.read("/var/lib/kiro-crew-host/deadline")) - before).toBeLessThan(200);
    });

    test("a wait that passes the deadline fails before CloudFormation's timeout, with the reason written first", () => {
        const h = new Harness({ BOOTSTRAP_TIMEOUT: "600" });
        // The first start was 500 seconds ago: the deadline (start + 600 - 120) is 20 seconds past.
        h.write(h.path("/var/lib/kiro-crew-host/deadline"), String(epoch() - 20));
        const r = h.run('check_deadline "waiting for volume vol-1 to be available"');
        expect(r.status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain(
            "ran out of time (10 minutes minus a safety margin) while waiting for volume vol-1",
        );
        expect(h.indexOf("cfn-signal --success false")).toBeGreaterThan(h.indexOf("aws ssm put-parameter"));
    });

    test("a command that runs past the deadline is stopped", () => {
        const h = new Harness();
        h.write(h.path("/var/lib/kiro-crew-host/deadline"), String(epoch() + 1));
        const r = h.run("bounded sleep 30");
        expect(r.status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("ran out of time while running sleep");
    });
});

describe("resuming", () => {
    test("a resumed bootstrap skips the steps that are done", () => {
        const h = new Harness();
        const r = h.run(`n=0; f() { n=$((n+1)); echo "ran $n"; }; step demo f; step demo f; step other f`);
        expect(r.stdout).toContain("step demo: starting");
        expect(r.stdout).toContain("step demo: done earlier, skipping");
        expect(r.stdout.match(/ran \d/g)).toEqual(["ran 1", "ran 2"]);
    });

    test("after a reboot in the middle, a second run does the steps that were not done and none of the others", () => {
        const h = fullRun();
        for (const name of ["packages", "user", "imds", "log-shipping"])
            h.write(h.path(`/var/lib/kiro-crew-host/done/${name}`), "");
        h.touch("user-exists");
        const r = runAll(h);
        expect(r.status).toBe(0);
        expect(h.called("dnf install")).toHaveLength(0);
        expect(h.called("iptables")).toHaveLength(0);
        expect(h.called("useradd")).toHaveLength(0);
        expect(h.called("describe-volumes").length).toBeGreaterThan(0);
        expect(h.called("--success true")).toHaveLength(1);
    });

    test("a run after the success signal only starts the gateway again and signals nothing", () => {
        const h = fullRun();
        expect(runAll(h).status).toBe(0);
        const signals = h.called("cfn-signal").length;
        const dnf = h.called("dnf install").length;
        const volumes = h.called("describe-volumes").length;
        const second = runAll(h);
        expect(second.status).toBe(0);
        expect(h.called("cfn-signal")).toHaveLength(signals);
        expect(h.called("dnf install")).toHaveLength(dnf);
        expect(h.called("describe-volumes")).toHaveLength(volumes);
        expect(h.called("systemctl start kirocrew.service")).toHaveLength(2);
    });

    test("the key never appears in the log, the calls or the status parameter", () => {
        const h = fullRun();
        expect(runAll(h).status).toBe(0);
        for (const [name, text] of [
            ["the bootstrap log", h.log()],
            ["the calls", readFileSync(h.calls, "utf8")],
            ["the status parameter", h.value("ssm", "put-parameter")],
        ]) {
            expect(text, name).not.toContain(KEY);
        }
        expect(h.read("/var/lib/crew/lease-key")).toBe(`${KEY}\n`);
    });
});

describe("CH-7 the instance attaches the data volume itself and mounts it at the crew's data home", () => {
    test("CH-7 it waits for the volume to be available, attaches it to its own instance, finds its device by volume id", () => {
        const h = new Harness();
        volumeReady(h);
        h.aws("ec2", "describe-volumes", "in-use\ti-old", "in-use\ti-old", "available\tNone");
        const r = h.run("setup_volume");
        expect(r.status).toBe(0);
        expect(h.called("describe-volumes")).toHaveLength(3);
        const [attach] = h.called("attach-volume");
        expect(attach).toContain("--volume-id vol-0123456789abcdef0 --instance-id i-0abc123 --device /dev/sdf");
        expect(h.called("attach-volume")).toHaveLength(1);
        expect(h.indexOf("attach-volume")).toBeGreaterThan(
            h.callLog().findLastIndex((l) => l.includes("describe-volumes")) - 1,
        );
        expect(h.called(`blkid -o value -s TYPE ${DEVICE}`)).toHaveLength(1);
    });

    test("CH-7 a volume already attached to this instance (a reboot) is not attached again", () => {
        const h = new Harness();
        volumeReady(h);
        h.aws("ec2", "describe-volumes", "in-use\ti-0abc123");
        expect(h.run("setup_volume").status).toBe(0);
        expect(h.called("attach-volume")).toHaveLength(0);
    });

    test("CH-7 the volume mounts at the data mount and its crew directory is bind-mounted at ~/.kiro/crew, both in fstab", () => {
        const h = new Harness();
        volumeReady(h);
        h.aws("ec2", "describe-volumes", "available\tNone");
        expect(h.run("setup_volume").status).toBe(0);
        const fstab = h.read("/etc/fstab");
        expect(fstab).toContain(`UUID=11111111-2222-3333-4444-555555555555 ${DATA} xfs defaults,nofail 0 2`);
        expect(fstab).toContain(`${DATA}/crew ${HOME_DATA} none bind,nofail`);
        expect(h.called(`mount ${DATA}`).filter((l) => l === `mount ${DATA}`)).toHaveLength(1);
        expect(h.callLog()).toContain(`mount ${HOME_DATA}`);
        expect(h.callLog()).toContain(`chown crew:crew ${h.path(`${DATA}/crew`)}`);
    });

    test("CH-7 a volume that never becomes available fails with the state and holder, before the deadline", () => {
        const h = new Harness();
        volumeReady(h);
        h.aws("ec2", "describe-volumes", "in-use\ti-old");
        h.write(h.path("/var/lib/kiro-crew-host/deadline"), String(epoch() + 1));
        const r = h.run("setup_volume");
        expect(r.status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain(
            "waiting for volume vol-0123456789abcdef0 to be available (it is in-use, held by i-old)",
        );
        expect(h.called("attach-volume")).toHaveLength(0);
    });
});

describe("CH-27 the filesystem is created only when the volume has none", () => {
    test("CH-27 the label fits XFS's 12 characters, so mkfs.xfs accepts it", () => {
        const label = /^FS_LABEL=(\S+)$/m.exec(readFileSync(SCRIPT, "utf8"))?.[1] ?? "";
        expect(label).not.toBe("");
        expect(label.length).toBeLessThanOrEqual(12);
    });

    test("CH-27 a blank volume is formatted", () => {
        const h = new Harness();
        volumeReady(h, "");
        h.aws("ec2", "describe-volumes", "available\tNone");
        expect(h.run("setup_volume").status).toBe(0);
        expect(h.called("mkfs.xfs")).toEqual([`mkfs.xfs -q -L kiro-crew ${DEVICE}`]);
        expect(h.indexOf("mkfs.xfs")).toBeLessThan(h.indexOf(`mount ${DATA}`));
    });

    test("CH-27 a volume with a filesystem is never formatted, a restored snapshot with its version file included", () => {
        const h = new Harness();
        volumeReady(h, "xfs");
        h.write(h.path(`${DATA}/kiro-crew-version`), "0.14.2\n");
        h.aws("ec2", "describe-volumes", "available\tNone");
        expect(h.run("setup_volume").status).toBe(0);
        expect(h.called("mkfs")).toHaveLength(0);
    });

    test("CH-27 a volume created from a snapshot is never formatted, even when blkid finds no filesystem", () => {
        for (const blkid of ["no filesystem", "blkid exit 0 and nothing printed"]) {
            const h = new Harness();
            volumeReady(h, "");
            if (blkid.startsWith("blkid exit 0")) h.touch("blkid.rc", "0");
            h.aws("ec2", "describe-volumes", "available\tNone\tsnap-0123456789abcdef0");
            const r = h.run("setup_volume");
            expect(r.status, blkid).toBe(1);
            expect(h.called("mkfs")).toHaveLength(0);
            expect(h.callLog()).not.toContain(`mount ${DATA}`);
            expect(h.value("ssm", "put-parameter")).toContain(
                "volume vol-0123456789abcdef0 was created from snapshot snap-0123456789abcdef0 but blkid finds no filesystem",
            );
        }
        expect(new Harness().run("true").status).toBe(0);
    });

    test("CH-27 the volume's SnapshotId is read with the same describe-volumes call that finds the holder", () => {
        const h = new Harness();
        volumeReady(h);
        h.aws("ec2", "describe-volumes", "available\tNone\tsnap-0123456789abcdef0");
        expect(h.run("setup_volume").status).toBe(0);
        expect(h.called("describe-volumes")).toHaveLength(1);
        expect(h.called("describe-volumes")[0]).toContain("Volumes[0].[State,Attachments[0].InstanceId,SnapshotId]");
        // It has a filesystem, so it is kept and mounted.
        expect(h.called("mkfs")).toHaveLength(0);
        expect(h.callLog()).toContain(`mount ${DATA}`);
    });

    test("CH-27 a blkid that fails other than by finding nothing does not format", () => {
        const h = new Harness();
        volumeReady(h, "");
        h.touch("blkid.rc", "4");
        h.aws("ec2", "describe-volumes", "available\tNone");
        const r = h.run("setup_volume");
        expect(r.status).toBe(1);
        expect(h.called("mkfs")).toHaveLength(0);
        expect(h.callLog()).not.toContain(`mount ${DATA}`);
    });
});

describe("CH-9 a version change snapshots the volume before it is mounted read-write", () => {
    test("CH-9 the version file is read read-only, and the snapshot is created with its tags before the read-write mount", () => {
        const h = new Harness();
        volumeReady(h);
        h.write(h.path(`${DATA}/kiro-crew-version`), "0.14.1\n");
        h.aws("ec2", "describe-volumes", "available\tNone");
        h.aws("ec2", "create-snapshot", "snap-0123456789abcdef0");
        expect(h.run("setup_volume").status).toBe(0);
        const roMount = h.indexOf(`mount -o ro,norecovery ${DEVICE} ${DATA}`);
        const unmount = h.indexOf(`umount ${DATA}`);
        const snapshot = h.indexOf("create-snapshot");
        const rwMount = h.callLog().indexOf(`mount ${DATA}`);
        expect(roMount).toBeGreaterThanOrEqual(0);
        expect(unmount).toBeGreaterThan(roMount);
        expect(snapshot).toBeGreaterThan(unmount);
        expect(rwMount).toBeGreaterThan(snapshot);
        const [call] = h.called("create-snapshot");
        expect(call).toContain("--volume-id vol-0123456789abcdef0");
        expect(call).toContain(
            "--tag-specifications ResourceType=snapshot,Tags=[{Key=KiroCrewHost,Value=Stack/Crew},{Key=from,Value=0.14.1},{Key=to,Value=0.14.2}]",
        );
        // A snapshot is point-in-time when it starts: the script does not wait for it.
        expect(h.called("describe-snapshots")).toHaveLength(0);
        expect(h.called("wait snapshot")).toHaveLength(0);
    });

    test("CH-9 the same version, and a volume with no version file, are not snapshotted", () => {
        const same = new Harness();
        volumeReady(same);
        same.write(same.path(`${DATA}/kiro-crew-version`), "0.14.2\n");
        same.aws("ec2", "describe-volumes", "available\tNone");
        expect(same.run("setup_volume").status).toBe(0);
        expect(same.called("create-snapshot")).toHaveLength(0);

        const fresh = new Harness();
        volumeReady(fresh);
        fresh.aws("ec2", "describe-volumes", "available\tNone");
        expect(fresh.run("setup_volume").status).toBe(0);
        expect(fresh.called("create-snapshot")).toHaveLength(0);
    });

    test("CH-9 a failed snapshot stops the boot before the volume is mounted read-write", () => {
        const h = new Harness();
        volumeReady(h);
        h.write(h.path(`${DATA}/kiro-crew-version`), "0.14.1\n");
        h.aws("ec2", "describe-volumes", "available\tNone");
        h.awsFails("ec2", "create-snapshot");
        expect(h.run("setup_volume").status).toBe(1);
        expect(h.callLog()).not.toContain(`mount ${DATA}`);
        expect(h.value("ssm", "put-parameter")).toContain(
            "could not snapshot volume vol-0123456789abcdef0 before the upgrade from 0.14.1 to 0.14.2",
        );
    });

    test("CH-9 the version file is written only after the lease is connected", () => {
        const h = fullRun();
        h.status(STATUS.waiting, STATUS.accessDenied);
        expect(runAll(h).status).toBe(1);
        expect(h.exists(`${DATA}/kiro-crew-version`)).toBe(false);
    });
});

describe("CH-11 and CH-12 Kiro Crew is installed with the channel installer, at exactly kiroCrewVersion", () => {
    const setup = (settings: Record<string, string> = {}) => {
        const h = new Harness(settings);
        h.serve(INSTALLER_URL, '#!/bin/sh\necho "cli.sh $*" >> "$KCH_CALLS"\n');
        return h;
    };

    test("CH-11 the installer runs as crew with --version kiroCrewVersion, and kirocrew --version must report exactly it", () => {
        const h = setup();
        expect(h.run("install_kiro_crew").status).toBe(0);
        expect(h.called("cli.sh --version 0.14.2")).toHaveLength(1);
        expect(h.called("runuser -u crew -- env")).not.toHaveLength(0);
        expect(
            h.called("curl -fsSL --proto =https --tlsv1.2 --retry 3 https://download.crew.kiro.dev/cli.sh"),
        ).toHaveLength(1);
    });

    test("CH-11 a kirocrew that reports another version fails the bootstrap", () => {
        const h = setup();
        h.touch("kirocrew-version", "0.14.1");
        const r = h.run("install_kiro_crew");
        expect(r.status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain('kirocrew --version says "kirocrew 0.14.1", not 0.14.2');
    });

    test("CH-11 an installer that exits 3 (the engine cannot run here) fails, because agent.kas_bundle would send every chat to it", () => {
        const h = new Harness();
        h.serve(INSTALLER_URL, '#!/bin/sh\necho "cli.sh $*" >> "$KCH_CALLS"\nexit 3\n');
        expect(h.run("install_kiro_crew").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("Kiro Crew's own engine cannot run on this host");
        expect(h.called("cfn-signal --success false")).toHaveLength(1);
    });

    test("CH-11 an installer that fails stops the bootstrap with its status", () => {
        const h = new Harness();
        h.serve(INSTALLER_URL, "#!/bin/sh\nexit 1\n");
        expect(h.run("install_kiro_crew").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("the Kiro Crew installer exited with status 1");
    });

    test("CH-12 an installer whose SHA-256 differs from installerSha256 is refused and never run", () => {
        const h = setup({ INSTALLER_SHA256: "0".repeat(64) });
        const r = h.run("install_kiro_crew");
        expect(r.status).toBe(1);
        expect(h.called("cli.sh --version")).toHaveLength(0);
        expect(h.value("ssm", "put-parameter")).toContain("refusing to run it");
        expect(h.value("ssm", "put-parameter")).toContain("installerSha256");
    });

    test("CH-12 an installer that matches installerSha256 runs, and an unset installerSha256 pins nothing", () => {
        const body = '#!/bin/sh\necho "cli.sh $*" >> "$KCH_CALLS"\n';
        const h = new Harness({ INSTALLER_SHA256: sha256(body) });
        h.serve(INSTALLER_URL, body);
        expect(h.run("install_kiro_crew").status).toBe(0);
        expect(h.called("cli.sh --version 0.14.2")).toHaveLength(1);
    });
});

describe("CH-35 kiro-cli is installed at kiroCliVersion and refused when its SHA-256 differs", () => {
    const zip = "kiro-cli zip bytes";

    test("CH-35 the musl build for the architecture is downloaded as crew, verified, installed and checked", () => {
        const h = new Harness({ KIRO_CLI_SHA256: sha256(zip) });
        h.serve(KIRO_CLI_URL, zip);
        const r = h.run("install_kiro_cli");
        expect(r.status).toBe(0);
        expect(h.called(KIRO_CLI_URL)).toHaveLength(1);
        expect(h.called("unzip")).toHaveLength(1);
        expect(h.exists("/home/crew/.local/bin/kiro-cli")).toBe(true);
        expect(r.stdout).toContain("installed kiro-cli 3.8.2");
    });

    test("CH-35 a download whose SHA-256 differs is refused: it is removed and never unpacked", () => {
        const h = new Harness({ KIRO_CLI_SHA256: "1".repeat(64) });
        h.serve(KIRO_CLI_URL, zip);
        const r = h.run("install_kiro_cli");
        expect(r.status).toBe(1);
        expect(h.called("unzip")).toHaveLength(0);
        expect(h.exists("/home/crew/.cache/kiro-crew-host/kirocli.zip")).toBe(false);
        expect(h.value("ssm", "put-parameter")).toContain("kiroCliSha256 pins: refusing to install it");
    });

    test("CH-35 an installer that leaves no binary fails the bootstrap", () => {
        const h = new Harness({ KIRO_CLI_SHA256: sha256(zip) });
        h.serve(KIRO_CLI_URL, zip);
        h.touch("unzip-installs-nothing");
        const r = h.run("install_kiro_cli");
        expect(r.status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("kiro-cli did not install");
    });
});

describe("CH-38 mise is installed for the crew user and verified against the release's checksums", () => {
    const mise = "#!/bin/sh\necho 2026.12.4\n";
    const pinned = `MISE_SHA256_X64=${sha256(mise)}; MISE_SHA256_ARM64=${sha256(mise)};`;

    test("CH-38 the pinned release is downloaded as crew, verified and made executable in the crew's ~/.local/bin", () => {
        const h = new Harness();
        h.serve(MISE_URL, mise);
        expect(h.run(`${pinned} install_mise`).status).toBe(0);
        expect(h.exists("/home/crew/.local/bin/mise")).toBe(true);
        expect(statSync(h.path("/home/crew/.local/bin/mise")).mode & 0o777).toBe(0o755);
        expect(h.read("/home/crew/.bashrc")).toContain("mise activate bash");
    });

    test("CH-38 a binary whose SHA-256 differs from the published one is refused", () => {
        const h = new Harness();
        h.serve(MISE_URL, `${mise}tampered`);
        expect(h.run(`${pinned} install_mise`).status).toBe(1);
        expect(h.exists("/home/crew/.local/bin/mise")).toBe(false);
        expect(h.value("ssm", "put-parameter")).toContain("refusing to install it");
    });

    test("CH-38 the pinned version and both digests are constants of the script", () => {
        const text = readFileSync(SCRIPT, "utf8");
        expect(text).toMatch(/^MISE_VERSION=\d+\.\d+\.\d+$/m);
        expect(text).toMatch(/^MISE_SHA256_X64=[0-9a-f]{64}$/m);
        expect(text).toMatch(/^MISE_SHA256_ARM64=[0-9a-f]{64}$/m);
    });
});

describe("CH-39 extraPackages are installed one at a time, and a name dnf cannot find is skipped with a warning", () => {
    test("CH-39 aws-cfn-bootstrap and amazon-cloudwatch-agent are always installed; each extra package has its own dnf call", () => {
        const h = new Harness({ EXTRA_PACKAGES: "git nope-no-such-package jq" });
        const r = h.run("install_packages");
        expect(r.status).toBe(0);
        const [base] = h.called("dnf install -y aws-cfn-bootstrap");
        expect(base).toContain("amazon-cloudwatch-agent");
        expect(h.called("dnf install -y git")).toEqual(["dnf install -y git"]);
        expect(h.called("dnf install -y jq")).toEqual(["dnf install -y jq"]);
        expect(r.stdout).toContain("WARNING: extra package nope-no-such-package could not be installed with dnf");
        expect(h.called("cfn-signal")).toHaveLength(0);
    });

    test("without extra packages only the base packages are installed", () => {
        const h = new Harness();
        expect(h.run("install_packages").status).toBe(0);
        expect(h.called("dnf install")).toHaveLength(1);
    });

    test("a base package dnf cannot install fails the bootstrap", () => {
        const h = new Harness();
        h.write(`${h.bin}/dnf`, "#!/bin/bash\nexit 1\n");
        chmodSync(`${h.bin}/dnf`, 0o755);
        expect(h.run("install_packages").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("could not install the base packages");
    });
});

describe("CH-21 the gateway runs as a user without sudo", () => {
    test("CH-21 crew is created with a home and no extra groups, and no sudoers entry", () => {
        const h = new Harness();
        expect(h.run("create_user").status).toBe(0);
        const [call] = h.called("useradd");
        expect(call).toContain("--create-home");
        expect(call).toMatch(/ crew$/);
        expect(call).not.toMatch(/ -G | --groups|-g /);
        expect(call).not.toContain("wheel");
        expect(h.exists("/etc/sudoers.d/crew")).toBe(false);
        expect(h.called("sudo")).toHaveLength(0);
    });

    test("CH-21 a crew user in an admin group fails the bootstrap", () => {
        const h = new Harness();
        h.touch("crew-groups", "crew wheel\n");
        expect(h.run("create_user").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("crew is in an admin group");
    });

    test("CH-21 a sudoers entry for crew fails the bootstrap", () => {
        const h = new Harness();
        h.write(h.path("/etc/sudoers.d/90-crew"), "crew ALL=(ALL) NOPASSWD:ALL\n");
        expect(h.run("create_user").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("crew has a sudoers entry");
    });

    test("CH-21 the gateway's unit runs as crew", () => {
        const h = new Harness();
        h.run("install_gateway_unit");
        const unit = h.read("/etc/systemd/system/kirocrew.service");
        expect(unit).toContain("User=crew");
        expect(unit).toContain("ExecStart=/home/crew/.local/bin/kirocrew gateway");
        expect(unit).toContain("Environment=KIROCREW_PORT=5476");
    });
});

describe("CH-30 the crew user is refused the instance metadata service", () => {
    test("CH-30 an owner-match rule rejects crew's uid to 169.254.169.254, and to fd00:ec2::254 for IPv6", () => {
        const h = new Harness();
        expect(h.run("block_imds").status).toBe(0);
        expect(
            h
                .called("iptables -w -I OUTPUT 1 -m owner --uid-owner 1001 -d 169.254.169.254 -j REJECT")
                .filter((l) => l.startsWith("iptables")),
        ).toHaveLength(1);
        expect(h.called("ip6tables -w -I OUTPUT 1 -m owner --uid-owner 1001 -d fd00:ec2::254 -j REJECT")).toHaveLength(
            1,
        );
    });

    test("CH-30 a rule that is already there is not added again", () => {
        const h = new Harness();
        h.touch("rules-present");
        expect(h.run("block_imds").status).toBe(0);
        expect(h.called(" -I OUTPUT")).toHaveLength(0);
    });

    test("CH-30 it is persisted across reboots by a unit that runs before the gateway", () => {
        const h = new Harness();
        h.run("install_imds_unit");
        const unit = h.read("/etc/systemd/system/kiro-crew-host-imds-block.service");
        expect(unit).toContain("ExecStart=/usr/local/sbin/kiro-crew-host block-imds");
        expect(unit).toContain("Before=kirocrew.service");
        expect(unit).toContain("RemainAfterExit=yes");
        expect(h.called("systemctl enable kiro-crew-host-imds-block.service")).toHaveLength(1);
        expect(h.called("iptables -w -I OUTPUT")).not.toHaveLength(0);
        // The gateway unit waits for it.
        h.run("install_gateway_unit");
        expect(h.read("/etc/systemd/system/kirocrew.service")).toContain("Requires=kiro-crew-host-imds-block.service");
    });

    test("CH-30 the rule is in place before anything runs as crew", () => {
        const h = fullRun();
        expect(runAll(h).status).toBe(0);
        const rule = h.indexOf("iptables -w -I OUTPUT");
        const asCrew = h.indexOf("runuser -u crew");
        expect(rule).toBeGreaterThanOrEqual(0);
        expect(asCrew).toBeGreaterThan(rule);
    });

    test("CH-30 without the rule's tool the bootstrap fails instead of running crew unprotected", () => {
        const h = new Harness();
        h.write(`${h.bin}/iptables`, "#!/bin/bash\nexit 1\n");
        chmodSync(`${h.bin}/iptables`, 0o755);
        expect(h.run("block_imds").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain(
            "could not refuse crew the metadata service at 169.254.169.254",
        );
    });
});

describe("CH-13, CH-14 and CH-15 the key is written where the crew reads it, and the lease is configured", () => {
    const keyReady = (h: Harness) => {
        mounted(h, HOME_DATA);
        h.aws("secretsmanager", "get-secret-value", `kiro-crew/api-key\t${KEY}`);
    };

    test("CH-13 the key goes to /var/lib/crew/lease-key, mode 0400, owned by crew, and the lease config names it", () => {
        const h = new Harness();
        keyReady(h);
        expect(h.run("write_keys; configure_crew").status).toBe(0);
        expect(h.read("/var/lib/crew/lease-key")).toBe(`${KEY}\n`);
        expect(statSync(h.path("/var/lib/crew/lease-key")).mode & 0o777).toBe(0o400);
        expect(h.callLog()).toContain(`chown crew:crew ${h.path("/var/lib/crew/lease-key")}.new`);
        expect(h.called("kirocrew config set tunnel.relay_lease_credential /var/lib/crew/lease-key")).toHaveLength(1);
        expect(h.called("kirocrew config set tunnel.relay_lease_token_type API_KEY")).toHaveLength(1);
    });

    test("CH-14 the key is in the data home's .env as KIRO_API_KEY, mode 0600, other lines kept, and the engine signs in with it", () => {
        const h = new Harness();
        keyReady(h);
        h.write(h.path(`${HOME_DATA}/.env`), "OTHER=1\nKIRO_API_KEY=old\nMORE=two\n");
        expect(h.run("write_keys; configure_crew").status).toBe(0);
        expect(h.read(`${HOME_DATA}/.env`)).toBe(`OTHER=1\nMORE=two\nKIRO_API_KEY=${KEY}\n`);
        expect(statSync(h.path(`${HOME_DATA}/.env`)).mode & 0o777).toBe(0o600);
        expect(h.called("kirocrew config set agent.kas_api_key_sign_in true")).toHaveLength(1);
        // The key reaches Kiro Crew's own engine only when the engine is the route.
        expect(h.called("kirocrew config set agent.kas_bundle true")).toHaveLength(1);
    });

    test("CH-14 the key is written once when there is no .env yet", () => {
        const h = new Harness();
        keyReady(h);
        expect(h.run("write_keys").status).toBe(0);
        expect(h.read(`${HOME_DATA}/.env`)).toBe(`KIRO_API_KEY=${KEY}\n`);
    });

    test("CH-15 tunnel.relay_lease_region is kiroRegion", () => {
        for (const region of ["us-east-1", "eu-central-1", "eu-west-1"]) {
            const h = new Harness({ KIRO_REGION: region });
            expect(h.run("configure_crew").status).toBe(0);
            expect(h.called(`kirocrew config set tunnel.relay_lease_region ${region}`)).toHaveLength(1);
        }
    });

    test("CH-13 the key is not written to a data home that is not mounted", () => {
        const h = new Harness();
        h.aws("secretsmanager", "get-secret-value", `kiro-crew/api-key\t${KEY}`);
        expect(h.run("write_keys").status).toBe(1);
        expect(h.exists("/var/lib/crew/lease-key")).toBe(false);
        expect(h.value("ssm", "put-parameter")).toContain("is not mounted");
    });

    test("CH-13 the gateway's environment carries no KIROCREW_HOME, so the default data home is used", () => {
        const h = new Harness();
        h.run("install_gateway_unit");
        expect(h.read("/etc/systemd/system/kirocrew.service")).not.toContain("KIROCREW_HOME");
        expect(h.called("config set")).toHaveLength(0);
    });
});

describe("CH-16 the bootstrap fails with a message naming the console step", () => {
    test("CH-16 an empty secret fails with EX-1's message in the bootstrap-status parameter, naming the secret by its Name", () => {
        for (const answer of ["kiro-crew/api-key\tNone", "kiro-crew/api-key\t", "kiro-crew/api-key\t   "]) {
            const h = new Harness();
            mounted(h, HOME_DATA);
            h.aws("secretsmanager", "get-secret-value", answer);
            const r = h.run("write_keys");
            expect(r.status).toBe(1);
            expect(h.value("ssm", "put-parameter").startsWith(`failed: ${EX1}\n`)).toBe(true);
            expect(h.called("cfn-signal --success false")).toHaveLength(1);
            expect(h.exists("/var/lib/crew/lease-key")).toBe(false);
        }
    });

    test("CH-16 a secret that cannot be read fails and names the secret", () => {
        const h = new Harness();
        mounted(h, HOME_DATA);
        h.awsFails("secretsmanager", "get-secret-value", 254);
        expect(h.run("write_keys").status).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain(`could not read the secret ${SETTINGS.API_KEY_SECRET_ARN}`);
    });

    test("CH-16 a lease the relay refuses (HTTP 401) fails at once, naming the key, the Region and MCP tools", () => {
        const h = new Harness();
        h.status(STATUS.error401, STATUS.connected);
        const r = h.run("wait_connected");
        expect(r.status).toBe(1);
        expect(reads(h)).toBe(1);
        const value = h.value("ssm", "put-parameter");
        expect(value).toContain(
            "the relay refused the lease (error: the lease service refused the Crew's credential (HTTP 401)",
        );
        expect(value).toContain("Other hosts tab is not revoked");
        expect(value).toContain("kiroRegion (eu-central-1)");
        expect(value).toContain("MCP tools are On in AWS Console → Kiro → Controls");
        expect(h.called("cfn-signal --success true")).toHaveLength(0);
    });

    test("CH-16 an access refusal (remote access off, or the key not granted) is a refusal too, though the status keeps reconnecting", () => {
        const h = new Harness();
        h.status(STATUS.accessDenied);
        expect(h.run("wait_connected").status).toBe(1);
        expect(reads(h)).toBe(1);
        expect(h.value("ssm", "put-parameter")).toContain("remote access is turned off");
    });

    test("CH-16 the tunnel status reader's answers", () => {
        const answers: [string, string][] = [
            [STATUS.connected, "connected"],
            [STATUS.waiting, "waiting"],
            [STATUS.error401, "refused"],
            [STATUS.accessDenied, "refused"],
            ["not json", "unreadable"],
            ["{}", "unreadable"],
        ];
        for (const [body, kind] of answers) {
            const h = new Harness();
            h.status(body);
            const r = h.run("tunnel_status");
            expect(r.stdout.split("\t")[0], body).toBe(kind);
        }
        const down = new Harness();
        down.touch("gateway-down");
        expect(down.run("tunnel_status").stdout.split("\t")[0]).toBe("unreadable");
    });
});

describe("CH-22 the bootstrap log and the gateway's output are shipped to the log group", () => {
    test("CH-22 the CloudWatch agent is configured for both files into LOG_GROUP_NAME and started", () => {
        const h = new Harness();
        expect(h.run("setup_log_shipping").status).toBe(0);
        const config = JSON.parse(h.read("/opt/aws/amazon-cloudwatch-agent/etc/kiro-crew-host.json"));
        const files = config.logs.logs_collected.files.collect_list;
        expect(files.map((f: { file_path: string }) => f.file_path)).toEqual([
            "/var/log/crew-bootstrap.log",
            "/var/log/kirocrew-gateway.log",
        ]);
        for (const file of files) expect(file.log_group_name).toBe("Stack-CrewLogGroup");
        // Retention is the log group's; setting it here would need logs:DescribeLogGroups and PutRetentionPolicy.
        expect(JSON.stringify(config)).not.toContain("retention");
        expect(
            h.called(
                "amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/opt/aws/amazon-cloudwatch-agent/etc/kiro-crew-host.json",
            ),
        ).toHaveLength(1);
        expect(h.read("/etc/logrotate.d/kiro-crew-host")).toContain("copytruncate");
    });

    test("CH-22 the gateway's output is appended to the file the agent ships", () => {
        const h = new Harness();
        h.run("install_gateway_unit");
        expect(h.read("/etc/systemd/system/kirocrew.service")).toContain(
            "StandardOutput=append:/var/log/kirocrew-gateway.log",
        );
    });
});

describe("CH-31 the gateway's service stops before the data volume is unmounted", () => {
    test("CH-31 it requires the mounts of the data volume and the data home, which orders it after them and before their unmount", () => {
        const h = new Harness();
        h.run("install_gateway_unit");
        const unit = h.read("/etc/systemd/system/kirocrew.service");
        expect(unit).toContain(`RequiresMountsFor=${DATA} ${HOME_DATA}`);
        expect(unit).toContain("TimeoutStopSec=120");
        expect(h.called("systemctl enable kirocrew.service")).toHaveLength(1);
    });
});

describe("CH-32 the host publishes the Connected metric every minute", () => {
    test("CH-32 a connected lease puts Connected 1 in KiroCrewHost with the ConstructId dimension", () => {
        const h = new Harness();
        expect(h.run("publish_connected").status).toBe(0);
        const [call] = h.called("put-metric-data");
        expect(call).toContain(
            "--namespace KiroCrewHost --metric-name Connected --dimensions ConstructId=Crew --value 1",
        );
        expect(call).toContain("--region eu-north-1");
    });

    test("CH-32 a lease that is not connected, a refused one and a gateway that is down put 0", () => {
        for (const body of [STATUS.waiting, STATUS.error401, "garbage"]) {
            const h = new Harness();
            h.status(body);
            expect(h.run("publish_connected").status).toBe(0);
            expect(h.called("put-metric-data")[0]).toContain("--value 0");
        }
        const down = new Harness();
        down.touch("gateway-down");
        down.run("publish_connected");
        expect(down.called("put-metric-data")[0]).toContain("--value 0");
    });

    test("CH-32 a metric that cannot be put fails the run, so systemd shows it", () => {
        const h = new Harness();
        h.awsFails("cloudwatch", "put-metric-data");
        expect(h.run("publish_connected").status).toBe(1);
    });

    test("CH-32 a one-minute timer runs publish-connected, and is enabled after the success signal", () => {
        const h = new Harness();
        expect(h.run("install_metric_timer").status).toBe(0);
        expect(h.read("/etc/systemd/system/kiro-crew-host-metric.timer")).toContain("OnUnitActiveSec=1min");
        expect(h.read("/etc/systemd/system/kiro-crew-host-metric.service")).toContain(
            "ExecStart=/usr/local/sbin/kiro-crew-host publish-connected",
        );
        expect(h.called("systemctl enable --now kiro-crew-host-metric.timer")).toHaveLength(1);

        const full = fullRun();
        expect(runAll(full).status).toBe(0);
        expect(full.indexOf("systemctl enable --now kiro-crew-host-metric.timer")).toBeGreaterThan(
            full.indexOf("--success true"),
        );
    });
});

describe("the whole run", () => {
    test("every step runs in order and the run ends with one success signal", () => {
        const h = fullRun();
        const r = runAll(h);
        expect(r.status, h.log()).toBe(0);
        const order = [
            "dnf install -y aws-cfn-bootstrap",
            "useradd ",
            "iptables -w -I OUTPUT",
            "amazon-cloudwatch-agent-ctl",
            "aws ec2 describe-volumes",
            "aws ec2 attach-volume",
            `mount ${DATA}`,
            "cli.sh --version 0.14.2",
            "unzip",
            "aws secretsmanager get-secret-value",
            "kirocrew config set tunnel.relay_lease_credential",
            "systemctl start kirocrew.service",
            "curl -fsS --max-time 15 http://127.0.0.1:5476/api/tunnel/status",
            "cfn-signal --success true",
            "systemctl enable --now kiro-crew-host-metric.timer",
        ].map((text) => h.callLog().findIndex((l) => l.startsWith(text)));
        expect(
            order.every((i) => i >= 0),
            order.join(","),
        ).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(h.called("--success true")).toHaveLength(1);
        expect(h.called("--success false")).toHaveLength(0);
        expect(h.log()).toContain("=== the crew is up ===");
    });

    test("a refused lease ends the run with the failure signal and no version file", () => {
        const h = fullRun();
        h.status(STATUS.error401);
        const r = runAll(h);
        expect(r.status).toBe(1);
        expect(h.called("--success false")).toHaveLength(1);
        expect(h.called("--success true")).toHaveLength(0);
        expect(h.exists(`${DATA}/kiro-crew-version`)).toBe(false);
        expect(h.exists("/var/lib/kiro-crew-host/signalled")).toBe(false);
        expect(h.value("ssm", "put-parameter")).toContain("the relay refused the lease");
    });
});

/** A harness with everything a full run needs. */
function fullRun(): Harness {
    const zip = "kiro-cli zip bytes";
    const h = new Harness({ KIRO_CLI_SHA256: sha256(zip), EXTRA_PACKAGES: "git" });
    volumeReady(h);
    h.aws("ec2", "describe-volumes", "in-use\ti-old", "available\tNone");
    h.aws("secretsmanager", "get-secret-value", `kiro-crew/api-key\t${KEY}`);
    h.serve(INSTALLER_URL, '#!/bin/sh\necho "cli.sh $*" >> "$KCH_CALLS"\n');
    h.serve(KIRO_CLI_URL, zip);
    h.serve(MISE_URL, "#!/bin/sh\necho 2026.12.4\n");
    h.status(STATUS.waiting, STATUS.connected);
    return h;
}

const MISE_SHA = sha256("#!/bin/sh\necho 2026.12.4\n");

/** Runs the script's `run`, as the bootstrap unit does. */
function runAll(h: Harness) {
    return h.run(`MISE_SHA256_X64=${MISE_SHA}; MISE_SHA256_ARM64=${MISE_SHA}; run`);
}
