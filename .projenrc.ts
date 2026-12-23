import { AwsCdkConstructLibraryProject } from "@nikovirtala/projen-constructs";
import type { TextFile } from "projen";
import { JobPermission } from "projen/lib/github/workflows-model";
import { NpmAccess } from "projen/lib/javascript";

const project = new AwsCdkConstructLibraryProject({
    name: "cdk-shared-kiro-crew-host",
    packageName: "@nikovirtala/cdk-shared-kiro-crew-host",
    npmAccess: NpmAccess.PUBLIC,
    npmProvenance: true,
    description:
        "AWS CDK construct that hosts a shared Kiro Crew on one EC2 instance, reached over SSM Session Manager and the Kiro relay, with no inbound ports.",
    repositoryUrl: "https://github.com/nikovirtala/cdk-shared-kiro-crew-host.git",
    cdkVersion: "2.278.0",
    constructsVersion: "10.8.1",
    license: "MIT",
    copyrightOwner: "Niko Virtala",
    stability: "experimental",
    keywords: ["aws-cdk", "cdk", "construct", "kiro", "kiro-crew", "ec2", "ssm", "agents"],
    // adr and issues run from node_modules for the git hooks; pinned to the versions in the agent setup.
    devDeps: ["@nikovirtala/projen-constructs", "@nikovirtala/adr@0.12.0", "@nikovirtala/issues@0.12.0"],
    projenrcTs: true,
    // projen-constructs pins a pnpm of its own. This one replaces it, and mise.toml and the emulator job below repeat it.
    pnpmVersion: "12.30.1",
    // projen has no version here on purpose. projen-constructs peers on one 0.x minor of projen, and only an
    // unpinned projen is in the upgrade task's npm-check-updates filter, whose --peer moves the two together.
});

// ark marks its logs' events as generated, so GitHub folds them in pull request diffs.
// projen owns .gitattributes, so the lines ark's init writes are declared here too.
project.gitattributes.addAttributes("docs/adr/events/**", "linguist-generated=true");
project.gitattributes.addAttributes("docs/issues/events/**", "linguist-generated=true");

// pnpm before 10 refuses pnpm-workspace.yaml without a packages field, so mise pins the pnpm
// that runs the project too, to the version packageManager in package.json names.
// The package is an allowlist: .npmignore is a denylist, and anything added to the repository
// (agent setup, design docs, ark logs) would otherwise ship. A new runtime file, such as a
// bootstrap script asset, is added here on purpose; test/package-contents.test.ts checks the list.
project.package.addField("files", [
    "lib/**/*.js",
    "lib/**/*.d.ts",
    "lib/assets/bootstrap.sh",
    "lib/assets/bootstrap.sh.gz.b64",
    ".jsii",
    "API.md",
]);

// tsc does not copy the bootstrap script the construct inlines into the user data; copy it beside the compiled code.
project.postCompileTask.exec(
    "mkdir -p lib/assets && cp src/assets/bootstrap.sh src/assets/bootstrap.sh.gz.b64 lib/assets/",
);

// The user data carries the script gzipped and base64-encoded, committed as a file so that the user data
// does not depend on the zlib of the machine that synthesizes it. A test fails until this task has run.
project.addTask("encode-script", {
    description: "Encode src/assets/bootstrap.sh into src/assets/bootstrap.sh.gz.b64 for the user data",
    exec: "node scripts/encode-script.mjs",
});

// ShellCheck runs on the bootstrap script before every build (GitHub's runners ship it; mise.toml
// lists it for local work).
const shellcheck = project.addTask("shellcheck", {
    description: "Check the bootstrap script and the real-installers driver with ShellCheck",
    exec: "shellcheck src/assets/bootstrap.sh test/real-installers.sh",
});
project.preCompileTask.spawn(shellcheck);

// The bootstrap's installers run for real on Amazon Linux 2023, and its AWS calls run against the AWS
// Emulator. Both jobs run when the script or this workflow changes, and by hand with the Kiro Crew
// version as an input (the downgrade test of task 2.3 starts from this job).
const realInstallers = project.github?.addWorkflow("real-installers");
realInstallers?.on({
    pullRequest: {
        paths: [
            "src/assets/**",
            "test/real-installers.sh",
            "test/emulator.test.ts",
            "test/bootstrap-script.ts",
            ".github/workflows/real-installers.yml",
        ],
    },
    workflowDispatch: {
        inputs: {
            kiro_crew_version: {
                description: "Kiro Crew version to install (X.Y.Z)",
                required: false,
                default: "0.14.2",
            },
            kiro_cli_version: {
                description: "kiro-cli version to install (X.Y.Z)",
                required: false,
                default: "3.8.2",
            },
        },
    },
});
realInstallers?.addJobs({
    installers: {
        name: "installers on Amazon Linux 2023",
        runsOn: ["ubuntu-24.04-arm"],
        permissions: { contents: JobPermission.READ },
        env: { CI: "true" },
        steps: [
            // v6: the repository's objects are SHA-256.
            { name: "Checkout", uses: "actions/checkout@v6" },
            {
                name: "Run the installers in an amazonlinux:2023 container",
                env: {
                    KIRO_CREW_VERSION: "${{ inputs.kiro_crew_version || '0.14.2' }}",
                    KIRO_CLI_VERSION: "${{ inputs.kiro_cli_version || '3.8.2' }}",
                },
                run: [
                    "mkdir -p ci-artifacts && chmod 777 ci-artifacts",
                    'docker run --rm --cap-add NET_ADMIN -v "$PWD:/repo" -w /repo \\',
                    "  -e KIRO_CREW_VERSION -e KIRO_CLI_VERSION -e ARTIFACTS=/repo/ci-artifacts -e REQUIRE_IMDS=1 \\",
                    "  amazonlinux:2023 bash test/real-installers.sh",
                ].join("\n"),
            },
            {
                name: "Upload the log",
                if: "always()",
                uses: "actions/upload-artifact@v7",
                with: { name: "real-installers-log", path: "ci-artifacts", "if-no-files-found": "warn" },
            },
        ],
    },
    emulator: {
        name: "AWS calls against the AWS Emulator",
        runsOn: ["ubuntu-24.04-arm"],
        permissions: { contents: JobPermission.READ },
        env: { CI: "true", EMULATOR_REQUIRED: "1", ARTIFACTS: "${{ github.workspace }}/ci-artifacts" },
        steps: [
            { name: "Checkout", uses: "actions/checkout@v6" },
            { name: "Setup pnpm", uses: "pnpm/action-setup@v6.1.1", with: { version: "12.30.1" } },
            {
                name: "Setup Node.js",
                uses: "actions/setup-node@v7.2.0",
                with: { "node-version": "26.13.1", "package-manager-cache": false },
            },
            { name: "Install dependencies", run: "pnpm i --no-frozen-lockfile" },
            {
                name: "Install the AWS Emulator",
                run: [
                    "curl -fsSLo aws-emulator.deb https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator_arm64.deb",
                    "sudo apt-get install -y ./aws-emulator.deb",
                    'echo "/opt/aws-emulator/bin" >> "$GITHUB_PATH"',
                ].join("\n"),
            },
            {
                name: "Run the emulator suite",
                run: "pnpm exec vitest run test/emulator.test.ts --coverage.enabled=false --reporter=verbose",
            },
            {
                name: "Upload the transcript",
                if: "always()",
                uses: "actions/upload-artifact@v7",
                with: { name: "emulator-transcript", path: "ci-artifacts", "if-no-files-found": "warn" },
            },
        ],
    },
});

// The real-installers job and the emulator suite write their logs here.
project.gitignore.exclude("/ci-artifacts/");

// The delivery board in docs/delivery is generated from the issue log and committed; it is never served.
project.addTask("board", {
    description: "Rebuild the delivery board's data from the issues and pull requests",
    exec: 'node docs/delivery/build-board.mjs --title "cdk-shared-kiro-crew-host delivery" --out docs/delivery',
    // `projen board --repo owner/name` for a clone whose origin is not on github.com.
    receiveArgs: true,
});
// The board is copied from nikovirtala/skills as it is, so Biome leaves it alone.
project.biome?.addFilePattern("!docs/delivery");

(project.tryFindFile("mise.toml") as TextFile).addLine('pnpm = "12.30.1"');
(project.tryFindFile("mise.toml") as TextFile).addLine('shellcheck = "0.11.0"');

project.synth();
