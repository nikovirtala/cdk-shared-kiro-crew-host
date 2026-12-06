# 1.2 Build the SharedKiroCrewHost construct's resources

## Goal
`src/` gets `SharedKiroCrewHost` and its properties: the Auto Scaling group of one with its launch template, rolling update policy and creation signal, the data volume, the instance role and its boundary, the security group, the log group, the bootstrap-status parameter, the `Connected` and no-instance alarms, and the stack outputs. The bootstrap itself is task 1.3; this task's user data runs a placeholder that 1.3 replaces.

## Notes
Implements CH-1, CH-2, CH-3, CH-6, CH-8 (without the lifecycle action, task 2.1), CH-17, CH-18, CH-19, CH-20, CH-24, CH-25, CH-26, CH-33 and CH-34; follows ADR-0010 (docs/design/shared-crew-host.md, "Overview", "Detailed design").
- Properties as in the design's API sketch, `kiroRegion` an enum of `us-east-1`, `eu-central-1`, `eu-west-1`; `machineImageId`, or a cached lookup (CH-25).
- The README gets a usage section with the console steps that stay with a person.

Carries Q-1's decision: the key comes in as a secret.

## Done when
- `test/` asserts the synthesized template for each requirement listed in Notes, one test per id, named with the id.
- `projen build` passes: jsii compiles, `API.md` documents every property, and the package-contents test still passes.
