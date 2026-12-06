# Publish the construct to npm only

## Context
projen can publish a jsii construct library to npm, PyPI, Maven, NuGet and Go. Each target adds a release job and a registry to set up (design Q-7).

## Decision
The construct is published to npm with trusted publishing. Other jsii targets are added when someone asks for one.

## Scope
.projenrc.ts and the release workflow it generates.

## Consequences
Releases need one registry. The API still compiles with jsii, so adding PyPI later is a projen option and a trusted-publisher setup.
