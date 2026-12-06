# Keep the data home at the default ~/.kiro/crew

## Context
The crew's data volume could be mounted at Kiro Crew's default data home or anywhere with `KIROCREW_HOME` pointing at it (design Q-8).

## Decision
The data volume is mounted at the `crew` user's `~/.kiro/crew`, and `KIROCREW_HOME` is not set.

## Scope
docs/design/shared-crew-host.md: state: the data volume and its handover.

## Consequences
The commands in Kiro Crew's docs work unchanged on the host. The installed release lives beside it in `~/.kiro/crew-venv` on the root volume.
