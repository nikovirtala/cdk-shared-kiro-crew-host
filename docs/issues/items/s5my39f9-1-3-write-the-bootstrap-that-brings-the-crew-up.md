# 1.3 Write the bootstrap that brings the crew up

## Goal
The instance's bootstrap, shipped with the construct as an asset and run as a systemd one-shot by the user data: refuse `crew` the metadata service, attach, format only when blank, snapshot on a version change and mount the data volume, install Kiro Crew, kiro-cli, mise and `extraPackages`, write the key files and config, start the gateway, wait for the tunnel status endpoint to report connected, signal, and publish `Connected` every minute; on failure, write the bootstrap-status parameter, then signal failure.

## Notes
Implements CH-4, CH-5, CH-7, CH-9, CH-11, CH-12, CH-13, CH-14, CH-15, CH-16, CH-21, CH-22, CH-27, CH-30, CH-31, CH-32, CH-35, CH-38 and CH-39; follows ADR-0003, ADR-0004, ADR-0005, ADR-0006 and ADR-0009 (docs/design/shared-crew-host.md, "Detailed design" and EX-1).
- Upstream's `src/kiro_crew/cloud/templates/kirocrew-ec2.yaml` is the reference for the boot-survival unit, the log tail in failures and the kiro-cli download with its checksum.
- The script is added to `files` in `.projenrc.ts`, and the package-contents test's allowlist with it.

Carries the decisions of Q-2 (kiro-cli), Q-3 (optional installer hash), Q-5 (the tunnel status endpoint), Q-8 (the default data home) and Q-10 (no sudo).

## Done when
- ShellCheck passes on the script.
- Tests run the script's steps with `aws`, `kirocrew`, `curl` and `systemctl` stubbed, one test per requirement listed in Notes, named with the id, including EX-1's empty-secret failure message in the bootstrap-status parameter.
- The synthesized user data runs the shipped script, and `npm pack` lists it.
