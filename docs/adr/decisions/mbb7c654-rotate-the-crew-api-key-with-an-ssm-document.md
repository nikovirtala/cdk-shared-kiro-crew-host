# Rotate the Crew API key with an SSM document

## Context
The key is written to two files at boot. A rotated key must reach them (design Q-6). Options weighed: replace the instance, or rewrite the files in place.

## Decision
The construct creates an SSM document that reads the secret, rewrites the lease key file and the `.env` entry, and restarts the gateway. Rotation is: new key in the console, update the secret, run the document, delete the old key in the console.

## Scope
docs/design/shared-crew-host.md: secrets.

## Consequences
Rotation costs a gateway restart, not an instance replacement. The document runs as root through Session Manager, so whoever may run it is an administrator of the crew.
