# Create the crew and its key in the Kiro console

## Context
Kiro documents no API or CloudFormation resource for creating a shared crew, its Crew API key or its users (design Q-1).

## Decision
The construct creates none of them. It takes the Crew API key as a Secrets Manager secret the consumer creates and fills from the crew's Other hosts tab, and its README lists the console steps.

## Scope
docs/design/shared-crew-host.md: what the construct owns, and what stays with a person.

## Consequences
The key never passes through a template or a pipeline. Creating a crew stays a one-time manual step; when Kiro offers an API, a superseding decision can bring it into the stack.
