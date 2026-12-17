# Spring notes sample

A small Maven project Harbor can scan. It is not a running service. `lib/spring-core-5.2.0.RELEASE.jar` is the upstream 5.2.0 jar so Dependency-Check can identify it. SpotBugs reads the compiled classes under `target/classes` after `javac`. The NVD cache for Dependency-Check is `~/.harbor/dependency-check-data`, filled from the project's JSON mirror because the NVD API requires a key.
