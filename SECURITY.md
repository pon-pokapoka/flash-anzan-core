# Security policy

Please report vulnerabilities privately through
[GitHub's private vulnerability reporting](https://github.com/pon-pokapoka/flash-anzan-core/security/advisories/new),
not as a public issue. Expect a first reply within a week.

The library treats replay codes, configs and player input as untrusted:
anything that makes decoding or generation crash, hang, allocate without
bound or behave non-deterministically is in scope.
