# Keep the installer script's checksum optional

## Context
The bootstrap installs Kiro Crew with its channel installer from `https://download.crew.kiro.dev/cli.sh`. The script verifies the channel manifest's signature against a pinned key and the wheel's SHA-256 against the signed digest, but the script itself is fetched over TLS without a pin (design Q-3).

## Decision
`installerSha256` is an optional property. When set, the bootstrap refuses an installer whose SHA-256 differs; when unset, it trusts TLS and the script's own verification.

## Scope
docs/design/shared-crew-host.md: installing a pinned release.

## Consequences
A deploy does not break when Kiro updates the script. A consumer who wants the script pinned can, and then updates the hash with each script change.
