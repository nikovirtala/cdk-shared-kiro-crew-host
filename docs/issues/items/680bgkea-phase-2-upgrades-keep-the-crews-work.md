# Phase 2: Upgrades keep the crew's work

## Goal
Make upgrades and recovery safe: wait for an idle crew before replacing the instance, back the crew up, restore it from a snapshot, rotate its key without a redeploy, and answer whether a release can read its successor's data home (Q-4).

## Notes
Checked on the same deployment as Phase 1's gate.

## Done when
- On the deployed crew, an upgrade between two Kiro Crew versions completes after the termination hook waits for idle, and the crew's memories and skills are as before (the design's EX-2).
- A deploy with `dataVolumeSnapshotId` set to a pre-upgrade snapshot brings the crew back with that snapshot's state (EX-4's restore, without the failed rollback).
- The key is rotated with the SSM document, and the crew reconnects with the new key.
- Q-4 is answered in task 2.3's issue, for the release pair the construct pins.
