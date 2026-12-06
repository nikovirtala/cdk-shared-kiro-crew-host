# Plan: Shared Kiro Crew host on one EC2 instance

The plan that builds the [design](../design/shared-crew-host.md). The work itself is tracked as issues: the plan is `xv58jps2`, its phases are `k8ajg2rb` and `680bgkea`, and their tasks are part of them. Progress is read from the issues and the [delivery board](../delivery/index.html?plan=shared-crew-host), never from this page.

## Roadmap

```mermaid
flowchart TB
    P1["Phase 1: A crew comes up and connects"] --> G1{{"Gate 1: a deployed crew shows Connected"}}
    G1 --> P2["Phase 2: Upgrades keep the crew's work"]
    P2 --> G2{{"Gate 2: an upgrade keeps the crew's work; restore and key rotation work; Q-4 answered"}}
    style P1 fill:#EDE1FF,stroke:#8556CC
```

Phase 1 is the one that changes what users see: it is the first release that hosts a crew.

## Ground rules

1. **One task, one pull request.** Each can be merged and released by itself, and each leaves `main` releasable.
2. **Every task has a way back.** A revert, released as the next version. No task moves data.
3. **A phase ends at its gate.** Later tasks may be built ahead, but nothing depends on a phase until its gate is met.

**Keeps running:** every merge to `main` publishes a release to npm, so every task's pull request must build, pass its tests and keep the package to its allowlist. Nothing is deployed from this repository; a crew depends on the construct only from the release a deployment pins.

## Phase 1: A crew comes up and connects

Build the construct and its bootstrap, so one deploy gives a shared crew that the Kiro console shows connected. Making it work comes first; the upgrade path's questions wait for Phase 2.

**Gate 1:** a release carrying tasks 1.1 and 1.2 deploys a crew that the bootstrap-status parameter, the `Connected` metric and the Kiro console all show connected. The deploy happens outside this repository, on the first deploy of [my-shared-kiro-crew](https://github.com/nikovirtala/my-shared-kiro-crew) or a scratch stack.

## Phase 2: Upgrades keep the crew's work

Make upgrades and recovery safe: wait for an idle crew before replacing the instance, back the crew up, restore it from a snapshot, rotate its key without a redeploy, and answer whether a release can read its successor's data home (Q-4). Tasks 2.1 and 2.2 can run side by side once 1.2 is merged; 2.3 needs nothing from the construct.

**Gate 2:** on the deployed crew, an upgrade between two Kiro Crew versions completes after the hook waits for idle and keeps the crew's memories and skills; a deploy with `dataVolumeSnapshotId` restores a pre-upgrade snapshot; the key rotates with the SSM document; and Q-4 is answered for the release pair the construct pins.

## Handing the work over

- **A task starts when what it reads exists,** whatever its phase. `issues ready` gives the order. Parallel tasks each get their own session and branch from `main`; pull requests are never stacked.
- **One task, one prompt,** written with the `coding-agent-feature-prompts` skill. It names the task id, the requirement ids, the Done when and the design section to read.
- **The pull request shows the evidence** its Done when asks for, and closes the task's issue in the same change, with a reason saying how each condition was met. It rebuilds the board's data (`pnpm exec projen board`) and commits it with the close.
- **A gate is checked, not assumed.** When a phase's last task merges, check the gate and close the phase issue with the evidence, or open the task that is missing. When the last gate is met, close the plan issue too.
