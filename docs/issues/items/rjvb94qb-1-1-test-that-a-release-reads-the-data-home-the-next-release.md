# 1.1 Test that a release reads the data home the next release wrote

## Goal
A CI job installs Kiro Crew release N, starts it until its data home is written, upgrades to N+1 and starts it, then installs N again on the same data home and checks that it starts and reads its memory. It answers Q-4 for the pairs the construct is tested with.

## Notes
Implements CH-40 and ADR-0001; closes Q-4 (docs/design/shared-crew-host.md, "State: the data volume and its handover" and EX-4).
- The workflow is declared in `.projenrc.ts` (projen owns `.github/workflows`), runs on a GitHub runner with no AWS, and takes the pairs from one list in the repository that task 1.3's default version follows.
- Kiro Crew may not start far enough to write a data home without a Kiro sign-in; if so, the job covers what it can (a `kirocrew snapshot` bundle written by N+1, restored by N) and says what it could not.
- The pull request carries the text of a question for kirodotdev/KiroCrew (are downgrades supported, can a release restore a newer snapshot bundle) for a person to post.

## Done when
- The job runs on the pull request for at least one pair (the current release and the one before it) and its log shows each step's outcome.
- This issue's close reason states the answer to Q-4 for that pair: reads, or fails with the error it printed.
- The question for kirodotdev/KiroCrew is in the pull request body.
