# A rolled-back update's boot overwrites the failure in the bootstrap-status parameter

## Goal
After a failed update, the rollback instance boots, connects and `finish()` writes `connected: …` to the bootstrap-status parameter, so the reason the failed instance wrote is gone from the parameter. EX-3 says the refusal stays in the parameter.

## Notes
Found in 1.3 (4qgt3g5a). The failed instance's reason is kept in the log group's `<instance id>/failure` stream (CH-41), so nothing is lost; the open question is whether the parameter should keep the last failure, or EX-3 should point at the stream.

## Done when
- EX-3 and the bootstrap agree on what the parameter holds after a rolled-back update, and a test names the requirement.
