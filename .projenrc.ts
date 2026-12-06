import { AwsCdkConstructLibraryProject } from "@nikovirtala/projen-constructs";

const project = new AwsCdkConstructLibraryProject({
    name: "cdk-shared-kiro-crew-host",
    description:
        "AWS CDK construct that hosts a shared Kiro Crew on one EC2 instance, reached over SSM Session Manager and the Kiro relay, with no inbound ports.",
    repositoryUrl: "https://github.com/nikovirtala/cdk-shared-kiro-crew-host.git",
    cdkVersion: "2.277.0",
    constructsVersion: "10.8.1",
    license: "MIT",
    copyrightOwner: "Niko Virtala",
    stability: "experimental",
    keywords: ["aws-cdk", "cdk", "construct", "kiro", "kiro-crew", "ec2", "ssm", "agents"],
    devDeps: ["@nikovirtala/projen-constructs"],
    projenrcTs: true,
    // projen-constructs builds on projen 0.104; 0.105 removed an enum it uses.
    projenVersion: "^0.104.31",
});

project.synth();
