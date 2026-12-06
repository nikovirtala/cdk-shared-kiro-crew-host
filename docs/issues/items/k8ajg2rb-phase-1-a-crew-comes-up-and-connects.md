# Phase 1: A crew comes up and connects

## Goal
Build the construct and its bootstrap, so one deploy gives a shared crew that the Kiro console shows connected, and answer whether a release can read its successor's data home (Q-4).

## Notes
The gate needs a deployment, which this repository never does: it is checked on the first deploy of nikovirtala/my-shared-kiro-crew, or a scratch stack, from the release that carries 1.3.

Q-7 (npm only) is already carried out by the release setup, and Q-9 is withdrawn: Kiro Crew's own snapshot replaced it, in task 2.1.

## Done when
- A release of the construct carrying tasks 1.2 and 1.3 is on npm.
- A stack using it deploys: `CREATE_COMPLETE`, the bootstrap-status parameter says the bootstrap succeeded, the `Connected` metric is 1, and the Kiro console shows the crew **Healthy** and **Connected**.
- Q-4 is answered in task 1.1's issue, for the release pair the construct pins.
