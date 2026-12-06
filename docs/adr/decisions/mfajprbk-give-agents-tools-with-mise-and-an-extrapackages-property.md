# Give agents tools with mise and an extraPackages property, without sudo

## Context
The `crew` user that runs the gateway has no sudo (design Q-10), so an agent cannot become root, but it also cannot install the toolchains it needs to work on repositories. Options weighed: mise in the user's home plus packages chosen at deploy time, sudo for `crew`, or nothing in the first version.

## Decision
The bootstrap installs mise for the `crew` user, in its home, so agents and projects install their own Node, pnpm, Python and other tools without sudo. An `extraPackages` property lists dnf packages the bootstrap installs as root, one at a time, skipping a name dnf cannot find with a warning, as upstream's template does. `crew` keeps no sudo.

## Scope
docs/design/shared-crew-host.md: the instance and its user, the bootstrap, and the construct's properties.

## Consequences
Agents can set up the projects they work on, and a deployment chooses its system packages in code. mise's tool directory lives in the user's home, so it is reinstalled when the instance is replaced unless it is placed on the data volume; the implementation decides which. A system package an agent needs at run time still needs a deploy.
