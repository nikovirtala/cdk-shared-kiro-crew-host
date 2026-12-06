# Test that a release reads the data home the next release wrote

## Context
A failed upgrade rolls back by starting the previous Kiro Crew release on a data home the new release may already have migrated (design Q-4, its weakest part). Kiro Crew does not say whether an older release can read a newer data home or restore a newer `kirocrew snapshot` bundle. Options weighed: ask the maintainers, test it ourselves, or rely on the pre-upgrade snapshot alone.

## Decision
A CI job in this repository installs release N, starts it until its data home is written, upgrades it to N+1, starts that, then installs N again and checks that it starts and reads its memory. It runs for every pair of releases the construct is tested with, on a GitHub runner, with no AWS. An issue on kirodotdev/KiroCrew asks whether downgrades are supported. The pre-upgrade EBS snapshot stays either way.

## Scope
The construct's CI and its supported-release list; docs/design/shared-crew-host.md, "State: the data volume and its handover" and EX-4.

## Consequences
A release pair that fails the test is known before a consumer deploys it, and the construct can refuse that pair or document the restore. The job needs Kiro Crew to start without a Kiro sign-in far enough to write its data home; if it cannot, the test covers less. It adds CI minutes per release pair.
