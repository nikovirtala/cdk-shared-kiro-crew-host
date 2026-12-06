# Review: Design document: Shared Kiro Crew host on one EC2 instance

- **Design:** [docs/design/shared-crew-host.md](../design/shared-crew-host.md)
- **Reviewer:** a fresh agent that did not draft the design, given only the design, the design-docs skill's review section and the sources the design cites
- **Date:** 2026-12-06
- **Verdict:** return to draft. The findings below were then addressed in the same pull request.

The mechanical check passed with no errors or warnings before the review. The reviewer confirmed that a rolling update terminates before it launches, that a rollback uses the previous update policy and waits for signals again, that the relay lease Region list, the derived lease URL and `agent.kas_api_key_sign_in` match the Kiro Crew source, and that the installer verification claims and the prior-art facts hold.

| # | Finding | Resolution |
| --- | --- | --- |
| 1 | A resource signal carries no reason, so CH-5 and the expected results of EX-1 and EX-3 could not be met. Upstream gets a reason by signalling a WaitCondition. | The bootstrap writes the reason to an SSM parameter before it signals failure (CH-5); EX-1 and EX-3 expect it there. A WaitCondition per launch-template change was weighed and not taken. |
| 2 | An image resolved from an SSM parameter changes on any deploy after AWS publishes a new one, replacing the instance. | The image lookup is cached in `cdk.context.json`; CH-25 requires two synths to produce the same image id. |
| 3 | The restore path was not designed, and a failed rollback ends in `UPDATE_ROLLBACK_FAILED`. | `dataVolumeSnapshotId` (CH-29) and EX-4, which walks through `continue-update-rollback` and the restore. |
| 4 | Kiro Crew has a native, consistent backup, `kirocrew snapshot`. | A daily `kirocrew snapshot --purpose backup` (CH-28) beside the EBS snapshots; Q-9 withdrawn; Q-4 asks about bundles too. |
| 5 | `ec2:CreateSnapshot` needs the snapshot resource, tagging needs `ec2:CreateTags`, and `ec2:DescribeVolumes` has no resource scoping. | The role's permissions are listed per action and resource; CH-8 points at that table. |
| 6 | Nothing stopped a later boot from formatting a populated volume. | CH-27. |
| 7 | Blocking the `crew` user from the metadata service is a cheap mitigation. | CH-30; the version is recorded in a file on the volume, not a tag. |
| 8 | The rolling update should suspend Auto Scaling processes, its pause is capped at one hour, and the instance refresh policy was not weighed. | CH-2 suspends the processes, CH-34 caps `bootstrapTimeout`, and the instance refresh policy is under Alternatives considered. |
| 9 | A retained volume is orphaned after a failed first create. | EX-1 expects the empty volume and the README says to delete it; `dataVolumeSnapshotId` brings an existing crew back. |
| 10 | `kirocrew secrets import --apply` adds values to the vault without prompts. | It moves only the Jira and channel secrets; the design now says so and explains why the vault would not protect the lease copy while `KIRO_API_KEY` sits in `.env`. |
| 11 | `MaxSize = 1` is not why the old instance terminates first. | Removed. |

The check now warns that the design is about 11 pages. The role's permission table and the fourth worked example account for the extra page; splitting them out would separate the volume handover from its restore.
