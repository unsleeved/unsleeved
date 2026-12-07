# Contributing to Unsleeved

Thanks for helping. Bug reports, corrections to the index and pull requests are all welcome. Please follow our [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), never a public issue.

New to the code? [docs/architecture.md](docs/architecture.md) and [docs/web.md](docs/web.md) explain how the pieces fit.

## The easiest contribution: a correction

Found a code Discogs doesn't mention, or the address it doesn't give? The best fix is at the source:

1. In the app, open the record and mark **Found a code** (or add the address off your card).
2. Press **Add it to Discogs**. It copies a line for the release notes and opens the release's edit page on Discogs. Paste the line at the end of the notes, add a short submission note, and save.

The next monthly index reads it from Discogs, and everyone with that pressing sees it.

If you'd rather not edit Discogs, use **File › Export Corrections…** (on the web, **Export Corrections** under Your Contributions) and open a pull request that adds the `.jsonl` file to [`corrections/`](corrections/README.md). You can also open a **Code correction** issue. Correction files hold release data only, never anything about you.

## Set up

### Mac app

- macOS 14 or later, Xcode 15.3 or later (Swift 5.10), and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`).
- The Xcode project is generated from `project.yml` and isn't in git. Run `xcodegen generate` after you pull or change `project.yml`.

```bash
xcodegen generate
xcodebuild -project Unsleeved.xcodeproj -scheme Unsleeved -destination 'platform=macOS' test
```

The app has no third-party packages. Please keep it that way unless there is a strong reason.

A Debug build can render every screen to PNG files, which helps when you change the UI:

```bash
xcodebuild -project Unsleeved.xcodeproj -scheme Unsleeved -configuration Debug -derivedDataPath build/dd-debug build
build/dd-debug/Build/Products/Debug/Unsleeved.app/Contents/MacOS/Unsleeved --snapshot out/shots --demo path/to/export.csv
```

### Web version

Node.js 22 and npm. See [web/README.md](web/README.md) for running it locally with sign-in.

```bash
cd web
npm ci
npm run typecheck
npm test
npm run build:page
```

### Index

Python 3 (standard library only) for stage 1, and the Swift tool `unsleeved-distill` for stage 2. `distill/smoke_test.sh` checks both on a tiny sample. A full build streams about 11 GB; see [distill/README.md](distill/README.md).

## Swift first

The Mac app's Swift code is the source of truth for detection, expiry dates, verdicts, marks and the Discogs note lines. The web version ports those rules to TypeScript in `web/src/shared/` and `web/src/worker/verdicts.ts`. Shared fixtures keep the two equal.

When you change one of those rules:

1. **Change the Swift** in `Sources/Core/` and add or update XCTest cases. New detection inputs go in `fixtures/detection-inputs.json`, the one fixture file edited by hand.
2. **Regenerate the fixtures** with `unsleeved-fixtures`. It needs a full `codes.sqlite` and `stage1.sqlite` from the dump month named in `fixtures/verdicts.json` (`meta.dump`), so the diff shows only your change. If you changed the detector, rebuild `codes.sqlite` with stage 2 first (about 40 seconds).

   ```bash
   xcodebuild -scheme unsleeved-fixtures -configuration Release -derivedDataPath build/dd build
   build/dd/Build/Products/Release/unsleeved-fixtures out/codes.sqlite out/stage1.sqlite fixtures
   ```

3. **Run the Swift tests.** `Tests/FixtureTests.swift` fails if the rules and the fixtures disagree.
4. **Port the change to TypeScript** until `npm test` in `web/` passes. The web tests read the same fixture files.

Never edit the generated files in `fixtures/` by hand. If you can't build the full index, say so in your pull request and describe the change; a maintainer can regenerate the fixtures.

## Style

- `.editorconfig` sets the basics: UTF-8, LF line endings, a final newline, 4 spaces in Swift, 2 spaces in TypeScript, JSON, YAML and Markdown.
- Match the code around you. Small functions, plain names, a short comment where the why isn't obvious.
- Words people see in the app are plain, friendly English in short sentences. Errors say what happened and what to do next.
- No personal data in the repository: no Discogs usernames, tokens, collection exports or covers. Test data is made up or comes from the CC0 dump.

## Commits and pull requests

- One logical change per commit, with a subject in plain English that says what changed, for example "Expiry dates: two-digit years are 20xx".
- Keep pull requests focused. Fill in the template: what changed, and the checklist.
- CI runs the Mac tests, the web tests and the distiller smoke test on every pull request. Please run the ones you touched before you push.
- UI changes: include a screenshot.

## Releasing

For maintainers.

1. Bump the version everywhere it lives: `MARKETING_VERSION` (and `CURRENT_PROJECT_VERSION`) in `project.yml`, `version` in `web/package.json`, `VERSION` in `web/src/shared/app.ts` and `distill/stage1_stream.py`, and the fallback in `AppInfo.version` (`Sources/Core/Discogs.swift`). `web/test/app.test.ts` fails if they disagree.
2. Add the release to [CHANGELOG.md](CHANGELOG.md).
3. Make sure a code index release (`index-YYYYMM`) exists. The release workflow bundles the newest one into the app and attaches it.
4. Tag `vX.Y.Z` and push the tag. The release workflow checks the tag against `project.yml`, builds the disk image and its checksum, and creates a draft release.
5. Check the draft and publish it.

The next monthly index release carries the new app too.

## Licence

By contributing you agree that your work is released under the project's [MIT licence](LICENSE).
