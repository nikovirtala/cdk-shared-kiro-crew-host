# 2.1 Wait for idle before an upgrade, back up and restore the crew

## Goal
The group gets a termination lifecycle hook that the instance completes once no session runs or after 15 minutes; the host runs `kirocrew snapshot --purpose backup --keep 7` daily; a Data Lifecycle Manager policy snapshots the data volume daily; `dataVolumeSnapshotId` creates the volume from a snapshot.

## Notes
Implements CH-10, CH-28, CH-29, CH-36 and CH-37, and CH-8's `autoscaling:CompleteLifecycleAction`; follows ADR-0002 (docs/design/shared-crew-host.md, "State: the data volume and its handover", EX-2 and EX-4).
- Which `kirocrew status` output means no session runs is found in Kiro Crew's source and named in the pull request.

## Done when
- Template tests for CH-8's lifecycle action, CH-10, CH-29 and CH-36, one per id.
- Bootstrap tests for CH-28 and CH-37 with stubbed commands, including the 15-minute cap.
