# 1.4 Give the data volume a label mkfs.xfs accepts

## Goal
The first real deploy failed: `mkfs.xfs -L kiro-crew-data` refused the 14-character label (XFS allows 12), so a blank data volume could never be formatted. The stubbed unit tests could not see it. Give the volume a label within the limit, prove it with the real `mkfs.xfs` on Amazon Linux 2023, and make the failure report pick a tool's refusal as the last error, not the script's own progress line.

## Notes
Implements CH-27 and CH-5 (docs/design/shared-crew-host.md). Found at Gate 1, on the first deploy of nikovirtala/my-shared-kiro-crew: the failure stream from task 1.3 carried the reason through the rollback.

## Done when
- The script names the label once (`FS_LABEL=kiro-crew`), and a CH-27 unit test fails on a label longer than 12 characters.
- The real-installers job formats a blank image file with the real `mkfs.xfs` and the script's label, reads the label back with `blkid`, and leaves an already formatted image untouched.
- A CH-5 unit test, from the deploy's own log lines, picks mkfs's refusal as the last error.
