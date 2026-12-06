# Wait for idle sessions before an upgrade terminates the instance

## Context
Every launch-template change, a version bump included, terminates the instance in a rolling update, which cuts off running sessions and scheduled jobs mid-work. Options weighed: accept it because upgrades are merged by a person, or hold the termination until the crew is idle.

## Decision
The Auto Scaling group gets a termination lifecycle hook. When the instance learns it is terminating (from its lifecycle state in the instance metadata, read by root), it stops accepting new sessions where Kiro Crew allows it, waits until no session is running, and completes the hook itself; the hook's heartbeat timeout caps the wait at 15 minutes, after which termination continues.

## Scope
docs/design/shared-crew-host.md: the Auto Scaling group, the bootstrap's shutdown path and the instance role.

## Consequences
Upgrades no longer cut off work that finishes within 15 minutes. An upgrade can take up to 15 minutes longer, which counts against the rolling update's one-hour pause together with the bootstrap. The role gains `autoscaling:CompleteLifecycleAction` on its own group. Which signal says "no session is running" is to be found in Kiro Crew (`kirocrew status` reports active sessions).
