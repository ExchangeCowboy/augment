# Checks and releases

## During development
Use the smallest real check of the requested behavior and directly affected code. A UI color change needs a rendered view, not every application test. Recurring bugs or difficult logic may warrant a focused automated regression. Keep useful existing tests.

The owner tests the disposable development installations. Copy changed code, restart Augment, report command failures, then stop. Do not add remote acceptance testing or guest-state preservation work.

## Before a numbered GitHub release
Only release when the owner requests it. Record the exact source commit and candidate version.

- Run `npm test`, `npm run check` and the offline demo from `code/`, with isolated test data and fake providers where appropriate.
- Build the actual distribution using the current packaging tools. Check that required runtime files and dependency metadata are included and private data is excluded.
- Exercise fresh install and update of an existing install on supported release platforms. Check settings/history preservation for real users; use disposable fixtures.
- Check startup and clean exit, a model reply and tool call, saved-history reopening, CLI and WebUI, enabled mods, and A2A where included in the release.
- Do not claim a platform or live model path passed when only a different platform or offline fixture was exercised.
- Reuse results for identical code. After fixes, rerun affected checks; repeat broad checks when shared code changes.
- Review outgoing history/assets for secrets and private information. Publish the version, package and short release notes together, then verify the published target and assets.

GitHub Actions supplies a manual release-check workflow. It runs checks without publishing a release. Passing automation is part of release testing, not proof of all live/platform checks above.

Source history is in Git. Test output and old development records stay in excluded local directories, not this checklist.
