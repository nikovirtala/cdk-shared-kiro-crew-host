import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The script under test: the one the construct ships. */
export const SCRIPT = join(__dirname, "..", "src", "assets", "bootstrap.sh");

export const ARCH = process.arch === "arm64" ? "aarch64" : "x86_64";

export const KEY = "ksk_TESTKEY0123456789abcdef";

/** Settings the construct's user data writes to the env file. */
export const SETTINGS: Record<string, string> = {
    KIRO_CREW_VERSION: "0.14.2",
    KIRO_CLI_VERSION: "3.8.2",
    KIRO_CLI_SHA256: "",
    KIRO_REGION: "eu-central-1",
    API_KEY_SECRET_ARN: "arn:aws:secretsmanager:eu-north-1:123456789012:secret:kiro-crew/api-key-AbCdEf",
    DATA_VOLUME_ID: "vol-0123456789abcdef0",
    BOOTSTRAP_STATUS_PARAMETER: "/Stack/Crew/bootstrap-status",
    LOG_GROUP_NAME: "Stack-CrewLogGroup",
    ASG_LOGICAL_ID: "CrewGroupASG4B3FA415",
    STACK_NAME: "Stack",
    AWS_REGION: "eu-north-1",
    CONSTRUCT_ID: "Crew",
    CONSTRUCT_PATH: "Stack/Crew",
    BOOTSTRAP_TIMEOUT: "1800",
};

const STATUS_CONNECTED = JSON.stringify({ state: "connected", url: "https://x.example", error: "", uptime: 3 });
export const STATUS = {
    connected: STATUS_CONNECTED,
    waiting: JSON.stringify({
        state: "reconnecting",
        url: "",
        error: "the credential file could not be read (FileNotFoundError); next try in 3s",
    }),
    error401: JSON.stringify({
        state: "error",
        url: "",
        error: "the lease service refused the Crew's credential (HTTP 401): check that tunnel.relay_lease_credential's credential is current",
    }),
    accessDenied: JSON.stringify({
        state: "reconnecting",
        url: "",
        error: 'the lease service refused this Crew (AccessDeniedException): remote access is turned off for this Crew\'s account or organization. The service said: "Invalid token"; next try in 890s',
    }),
};

const STUB_PRELUDE = `#!/bin/bash
name=\${0##*/}
printf '%s' "$name" >> "$KCH_CALLS"
for a in "$@"; do printf ' %s' "\${a//$'\\n'/ }" >> "$KCH_CALLS"; done
printf '\\n' >> "$KCH_CALLS"
S="$KCH_STUBS"
# pop_seq <file>: the first line of a file of lines; the last line stays for the calls after it.
pop_seq() { local f=$1 first; first=$(head -n1 "$f"); [ "$(wc -l < "$f")" -gt 1 ] && sed -i 1d "$f"; printf '%s\\n' "$first"; }
`;

const STUBS: Record<string, string> = {
    // aws <service> <op> ...: output from stubs/aws/<service>_<op>.seq (one answer per line, the last repeats);
    // the exit status from <service>_<op>.rc; the --value argument is kept in <service>_<op>.value and the
    // --log-events argument in <service>_<op>.events.
    aws: `
key=$1_$2
prev=
for a in "$@"; do
  [ "$prev" = --value ] && printf '%s' "$a" > "$S/aws/$key.value"
  [ "$prev" = --log-events ] && printf '%s' "$a" > "$S/aws/$key.events"
  prev=$a
done
[ -e "$S/aws/$key.rc" ] && { cat "$S/aws/$key.err" 2>/dev/null >&2; exit "$(cat "$S/aws/$key.rc")"; }
[ -e "$S/aws/$key.seq" ] && pop_seq "$S/aws/$key.seq"
exit 0`,
    // curl: the IMDS, the gateway and its tunnel status, and downloads from stubs/serve/<url with symbols as _>.
    curl: `
out=; url=
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; http*) url=$1 ;; esac; shift; done
case "$url" in
  *latest/api/token) [ -e "$S/imds-down" ] && exit 7; body=token ;;
  *meta-data/instance-id) body=$(cat "$S/instance-id") ;;
  *api/tunnel/status*) [ -e "$S/gateway-down" ] && exit 7; body=$(pop_seq "$S/status.seq") ;;
  http://127.0.0.1:*/) [ -e "$S/gateway-down" ] && exit 7; body=ok ;;
  *) f="$S/serve/$(printf '%s' "$url" | tr -c 'A-Za-z0-9' _)"; [ -e "$f" ] || exit 22; cp "$f" "\${out:-/dev/stdout}"; exit 0 ;;
esac
if [ -n "$out" ]; then printf '%s' "$body" > "$out"; else printf '%s' "$body"; fi`,
    runuser: `
shift 3
exec "$@"`,
    id: `
case "$*" in
  "-u crew") echo 1001 ;;
  "-nG crew") cat "$S/crew-groups" 2>/dev/null || echo crew ;;
  "crew") [ -e "$S/user-exists" ] || exit 1 ;;
  *) exit 1 ;;
esac`,
    useradd: `touch "$S/user-exists"`,
    mountpoint: `[ -e "$S/mounted/\${2//\\//_}" ]`,
    mount: `
mkdir -p "$S/mounted"; t="\${!#}"; touch "$S/mounted/\${t//\\//_}"`,
    umount: `rm -f "$S/mounted/\${1//\\//_}"`,
    blkid: `
case "$*" in
  *TYPE*) [ -e "$S/blkid.rc" ] && exit "$(cat "$S/blkid.rc")"; [ -s "$S/blkid.type" ] || exit 2; cat "$S/blkid.type" ;;
  *UUID*) echo 11111111-2222-3333-4444-555555555555 ;;
esac`,
    dnf: `
for a in "$@"; do [ "$a" = nope-no-such-package ] && { echo "No match for argument: $a" >&2; exit 1; }; done
exit 0`,
    kirocrew: `
case "$1" in
  --version) echo "kirocrew $(cat "$S/kirocrew-version")" ;;
  token) echo "http://localhost:5476?token=TOKEN123" ;;
esac`,
    unzip: `
mkdir -p kirocli
if [ -e "$S/unzip-installs-nothing" ]; then
  printf '#!/bin/sh\\nexit 1\\n' > kirocli/install.sh
else
  cat > kirocli/install.sh <<'EOF'
#!/bin/sh
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\necho kiro-cli 3.8.2\\n' > "$HOME/.local/bin/kiro-cli"
chmod +x "$HOME/.local/bin/kiro-cli"
EOF
fi
chmod +x kirocli/install.sh`,
    systemctl: "",
    chown: "",
    mkfs: "",
    "mkfs.xfs": "",
    iptables: `[ "$2" = -C ] && [ ! -e "$S/rules-present" ] && exit 1; exit 0`,
    ip6tables: `[ "$2" = -C ] && [ ! -e "$S/rules-present" ] && exit 1; exit 0`,
    "cfn-signal": "",
    "amazon-cloudwatch-agent-ctl": "",
};

/**
 * A shim that logs each call and its answer to a transcript, then runs the real `aws` (the emulator
 * suite). The key the tests use is masked in the transcript.
 */
const AWS_PASSTHROUGH = `
real=$(PATH="$KCH_REAL_PATH" command -v aws)
{ printf '$ aws'; for a in "$@"; do printf ' %q' "$a"; done; printf '\n'; } >> "$KCH_TRANSCRIPT"
out=$("$real" "$@" 2> "$S/aws-err"); rc=$?
{ printf '%s\n' "$out"; cat "$S/aws-err"; printf '(exit %s)\n\n' "$rc"; } | sed "s/$KCH_MASK/<the key>/g" >> "$KCH_TRANSCRIPT"
cat "$S/aws-err" >&2
[ -n "$out" ] && printf '%s\n' "$out"
exit "$rc"`;

export interface Result {
    status: number;
    stdout: string;
    stderr: string;
}

/** A root prefix with stubs on PATH, and the script sourced into each snippet. */
export class Harness {
    readonly root: string;
    readonly stubs: string;
    readonly bin: string;
    readonly calls: string;
    readonly transcript: string;
    env: Record<string, string>;

    constructor(settings: Record<string, string> = {}, options: { passthrough?: boolean } = {}) {
        const dir = mkdtempSync(join(tmpdir(), "kch-"));
        this.root = join(dir, "root");
        this.stubs = join(dir, "stubs");
        this.bin = join(dir, "bin");
        this.calls = join(dir, "calls.log");
        for (const d of [this.root, this.stubs, this.bin, join(this.stubs, "aws"), join(this.stubs, "serve")]) {
            mkdirSync(d, { recursive: true });
        }
        writeFileSync(this.calls, "");
        for (const d of ["/etc/logrotate.d", "/var/lib/crew", "/var/log", "/home/crew/.kiro/crew"]) {
            mkdirSync(join(this.root, d), { recursive: true });
        }
        const stubs = options.passthrough ? { ...STUBS, aws: AWS_PASSTHROUGH } : STUBS;
        for (const [name, body] of Object.entries(stubs)) {
            const path = name === "cfn-signal" ? this.path("/opt/aws/bin/cfn-signal") : join(this.bin, name);
            const file =
                name === "amazon-cloudwatch-agent-ctl"
                    ? this.path("/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl")
                    : path;
            mkdirSync(join(file, ".."), { recursive: true });
            writeFileSync(file, STUB_PRELUDE + body + "\n");
            chmodSync(file, 0o755);
        }
        this.write(join(this.stubs, "instance-id"), "i-0abc123");
        this.write(join(this.stubs, "kirocrew-version"), SETTINGS.KIRO_CREW_VERSION);
        this.write(join(this.stubs, "status.seq"), `${STATUS.connected}\n`);
        this.env = {
            PATH: `${this.bin}:${process.env.PATH}`,
            HOME: dir,
            KCH_ROOT: this.root,
            KCH_NAP: "0",
            KCH_CALLS: this.calls,
            KCH_STUBS: this.stubs,
            KCH_CREW_PATH: `${this.bin}:/usr/bin:/bin`,
            KCH_REAL_PATH: process.env.PATH ?? "",
            KCH_TRANSCRIPT: join(dir, "transcript.txt"),
            KCH_MASK: KEY,
            ...SETTINGS,
            ...settings,
        };
        this.transcript = join(dir, "transcript.txt");
        writeFileSync(this.transcript, "");
    }

    path(p: string): string {
        return join(this.root, p);
    }

    write(file: string, content: string): void {
        mkdirSync(join(file, ".."), { recursive: true });
        writeFileSync(file, content);
    }

    /** Sets what a stubbed `aws <service> <op>` answers: one line per call, the last repeating. */
    aws(service: string, op: string, ...answers: string[]): void {
        this.write(join(this.stubs, "aws", `${service}_${op}.seq`), `${answers.join("\n")}\n`);
    }

    awsFails(service: string, op: string, status = 254): void {
        this.write(join(this.stubs, "aws", `${service}_${op}.rc`), String(status));
    }

    /** The tunnel status answers, one per call, the last repeating. */
    status(...answers: string[]): void {
        this.write(join(this.stubs, "status.seq"), `${answers.join("\n")}\n`);
    }

    serve(url: string, content: string | Buffer): void {
        this.write(join(this.stubs, "serve", url.replace(/[^A-Za-z0-9]/g, "_")), content as string);
    }

    touch(name: string, content = ""): void {
        this.write(join(this.stubs, name), content);
    }

    /** Runs a bash snippet with the script sourced. */
    run(snippet: string, env: Record<string, string> = {}): Result {
        const result = spawnSync("bash", ["-c", `source "${SCRIPT}"\n${snippet}`], {
            env: { ...this.env, ...env },
            encoding: "utf8",
            timeout: 60_000,
        });
        return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
    }

    callLog(): string[] {
        return readFileSync(this.calls, "utf8").split("\n").filter(Boolean);
    }

    /**
     * Calls whose line contains the text. A command run as crew is logged twice, by `runuser` and by
     * the command's own stub: the `runuser` line only counts when the text names it.
     */
    called(text: string): string[] {
        const viaRunuser = text.startsWith("runuser");
        return this.callLog().filter((line) => line.includes(text) && (viaRunuser || !line.startsWith("runuser ")));
    }

    indexOf(text: string): number {
        return this.callLog().findIndex((line) => line.includes(text));
    }

    read(p: string): string {
        return readFileSync(this.path(p), "utf8");
    }

    exists(p: string): boolean {
        return existsSync(this.path(p));
    }

    value(service: string, op: string): string {
        return readFileSync(join(this.stubs, "aws", `${service}_${op}.value`), "utf8");
    }

    /** The events the last `aws logs put-log-events` was given. */
    events(): { timestamp: number; message: string }[] {
        return JSON.parse(readFileSync(join(this.stubs, "aws", "logs_put-log-events.events"), "utf8"));
    }

    log(): string {
        return this.exists("/var/log/crew-bootstrap.log") ? this.read("/var/log/crew-bootstrap.log") : "";
    }
}

export function sha256(content: string | Buffer): string {
    return execFileSync("sha256sum", { input: content, encoding: "utf8" }).split(" ")[0];
}
