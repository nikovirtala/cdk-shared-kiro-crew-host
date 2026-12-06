import { AwsCdkConstructLibraryProject } from "@nikovirtala/projen-constructs";
import type { TextFile } from "projen";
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
    devDeps: ["@nikovirtala/projen-constructs", "@nikovirtala/adr@0.10.0", "@nikovirtala/issues@0.10.0"],
    projenrcTs: true,
    // projen-constructs builds on projen 0.104; 0.105 removed an enum it uses.
    projenVersion: "^0.104.31",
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
project.package.addField("files", ["lib/**/*.js", "lib/**/*.d.ts", "lib/assets/bootstrap.sh", ".jsii", "API.md"]);

// tsc does not copy the bootstrap script the construct inlines into the user data; copy it beside the compiled code.
project.postCompileTask.exec("mkdir -p lib/assets && cp src/assets/bootstrap.sh lib/assets/bootstrap.sh");

// The delivery board in docs/delivery is generated from the issue log and committed; it is never served.
project.addTask("board", {
    description: "Rebuild the delivery board's data from the issues and pull requests",
    exec: 'node docs/delivery/build-board.mjs --title "cdk-shared-kiro-crew-host delivery" --out docs/delivery',
});
// The board is copied from nikovirtala/skills as it is, so Biome leaves it alone.
project.biome?.addFilePattern("!docs/delivery");

(project.tryFindFile("mise.toml") as TextFile).addLine('pnpm = "12.16.1"');

project.synth();
