### Added

- Add a separate unsigned Windows test-build workflow on the 0.81.2 recovery branch. It
  refuses source below database schema 71, runs the schema-71 migration test, verifies the
  packaged app, and uploads the installer, source identity report, and separate local bridge
  companion. It does not publish a release or access a user database.
