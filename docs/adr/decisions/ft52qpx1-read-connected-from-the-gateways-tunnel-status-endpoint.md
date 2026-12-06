# Read connected from the gateway's tunnel status endpoint

## Context
The bootstrap signals success, and the host publishes its `Connected` metric, only when the relay lease is connected (design Q-5). Kiro Crew's remote crew doc says `kirocrew remote-control status` reads only the stored sign-in and does not see what a running gateway is connected to, so it reports "on" while a lease is refused. The console's health view has no API.

## Decision
Connected means the running gateway's tunnel status endpoint on loopback, `/api/tunnel/status`, reports the lease connected. The bootstrap and the metric timer read it with a dashboard token from `kirocrew token`.

## Scope
docs/design/shared-crew-host.md: coming up, and proving it; the `Connected` metric.

## Consequences
The signal and the metric see the lease the running gateway holds. The endpoint's response shape is Kiro Crew's internal API, so a release can change it; the downgrade test's job and the bootstrap's tests should pin what they read.
