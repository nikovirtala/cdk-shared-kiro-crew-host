# 1.3 Keep a failed first create's reason in the log group

## Goal
A deploy whose first create fails leaves its reason somewhere a person can read after CloudFormation's rollback. Today the bootstrap writes the reason to the bootstrap-status parameter, but that parameter belongs to the stack, so the rollback of a failed create deletes it; the reason then survives only in the log group's bootstrap stream, and only when the failure came after the CloudWatch agent started. EX-1 and the README say the parameter is retained, which is wrong. After this task, `fail()` also writes the reason straight into the construct's log group, which CDK retains, so it survives every failure, from the first step on.

## Notes
Implements CH-5 and the new CH-41. Corrects EX-1 and "Coming up, and proving it" in docs/design/shared-crew-host.md, and the README's status line and failure text. The bootstrap writes `<instance id>/failure` with the AWS CLI only (no CloudWatch agent, no package installed after the first step); the construct makes the log group's retention explicit.

## Done when
- The CH-41 tests pass: `fail()` creates the stream and puts the event after the parameter and before the signal, the event holds the reason and never the key, a failing logs call still lets the signal out, and an unreadable instance id still writes a stream. CH-5's tests still pass.
- A template test shows the log group with DeletionPolicy and UpdateReplacePolicy Retain.
- The emulator suite shows a failure writing the stream and the event, read back with get-log-events.
- CI is green: build, package-js and the real-installers jobs.
- The design (CH-41, EX-1, "Coming up, and proving it") and the README say where the reason is after a failed create and after a failed update.
