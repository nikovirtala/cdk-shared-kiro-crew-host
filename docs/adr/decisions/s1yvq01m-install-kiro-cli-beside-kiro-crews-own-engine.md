# Install kiro-cli beside Kiro Crew's own engine

## Context
With `agent.kas_api_key_sign_in`, chats run on Kiro Crew's own engine signed in with the Crew API key. Kiro Crew can also run its chats on kiro-cli over ACP, the default on a source install, and kiro-cli reads `KIRO_API_KEY` from the environment unasked. Options weighed: the engine alone, or kiro-cli as well (design Q-2).

## Decision
The bootstrap installs kiro-cli at a pinned version, verified against a pinned SHA-256 as upstream's template does, as the `crew` user. It signs in with the same Crew API key through `KIRO_API_KEY` in the data home's `.env`. Kiro Crew's own engine stays installed and signed in with the key too.

## Scope
docs/design/shared-crew-host.md: installing a pinned release, the bootstrap and the construct's properties (a `kiroCliVersion` and its checksum).

## Consequences
Features that need kiro-cli work from the first deploy, and a crew can switch its backend without a redeploy. The construct carries a second version to pin and upgrade. Both backends spend the crew's seat. Amazon Linux 2023's glibc decides which kiro-cli build the bootstrap installs; upstream uses the musl build there.
