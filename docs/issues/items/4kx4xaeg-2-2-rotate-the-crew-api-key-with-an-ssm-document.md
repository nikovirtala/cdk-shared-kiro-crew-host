# 2.2 Rotate the Crew API key with an SSM document

## Goal
The construct creates an SSM document that reads the secret, rewrites the lease key file and the `.env` entry with the bootstrap's own key step, and restarts the gateway.

## Notes
Implements CH-23; follows ADR-0008 (docs/design/shared-crew-host.md, "Secrets"). The README's rotation steps: new key in the console, update the secret, run the document, delete the old key.

Carries Q-6's decision.

## Done when
- A template test finds the document and its permissions (CH-23).
- A bootstrap test runs the key step twice with two stubbed secret values and finds the second in both files.
