# Releasing Eloterm

Installed copies of Eloterm look for updates on the GitHub Releases of `agneliox/eloterm`
([RFC 0002](../rfcs/0002-architecture-and-technology.md)). electron-updater reads the `latest*.yml` files that
electron-builder writes next to the packages, so a release must carry both. Installed copies can only read the
releases of a public repository.

## 1. Set the version

Raise `version` in `package.json` (for example `0.1.0` to `0.2.0`). An installed copy updates only to a higher version.

```bash
npm version minor --no-git-tag-version
```

## 2. Build: push a tag (usual way)

The release workflow (`.github/workflows/release.yml`) does the builds on GitHub's Linux, macOS and Windows machines.
Commit the version change, then tag it with the same version and push both:

```bash
git commit -am "release: v0.2.0"
```

```bash
git tag v0.2.0
```

```bash
git push && git push origin v0.2.0
```

The workflow first checks that the tag matches `package.json`, then runs the build, lint and unit tests, then builds
each system's packages and uploads them with their `latest*.yml` files to a draft release named after the version.
Each run also keeps the packages as downloads on its page. Running it by hand (Actions → Release → Run workflow)
builds the packages without uploading them to a release, as a trial.

Signing uses repository secrets when they are set (Settings → Secrets and variables → Actions); without them the
builds are unsigned:

| Secret | For |
| --- | --- |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | The Developer ID Application certificate (.p12, base64) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarising the macOS app |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | The Windows code-signing certificate (.pfx, base64) and its password |

Linux is built inside an Ubuntu 22.04 container, so the packages run on any system with glibc 2.35 or newer; the
workflow fails if a native module needs more. A package built on a newer system (`ubuntu-latest`, or your own
workstation) may only run on systems as new as that one.

## 2b. Build on each system by hand

Each package is built on the system it is for, because node-pty is compiled for it. Building with `--publish always`
uploads the packages and the `latest*.yml` files to a draft release named after the version. It needs a GitHub token
that can write to the repository's releases:

```bash
export GH_TOKEN=<a token with contents: write on agneliox/eloterm>
```

On Linux (AppImage and deb, plus `latest-linux.yml`):

```bash
npm run build && npx electron-builder --linux AppImage deb --publish always
```

On macOS (dmg and zip, plus `latest-mac.yml`; the zip is what updates use):

```bash
npm run build && npx electron-builder --mac dmg zip --arm64 --x64 --publish always
```

On Windows (the NSIS installer, plus `latest.yml`):

```bash
npm run build && npx electron-builder --win nsis --publish always
```

Without `--publish always`, the same commands build into `release/` and upload nothing.

## 3. Publish the release

On GitHub, open the draft release, check that every system's files and its `latest*.yml` are there, write the notes,
and publish it. Installed copies with automatic checks on find it within six hours, or at once with
Help → Check for Updates.

## The files of a release

| File | For |
| --- | --- |
| `eloterm-<version>-x86_64.AppImage` | Linux, any distribution; updates itself |
| `eloterm-<version>-amd64.deb` | Debian and Ubuntu; updated with the package manager |
| `eloterm-<version>-arm64.dmg`, `eloterm-<version>-x64.dmg` | macOS on Apple silicon and on Intel |
| `eloterm-<version>-arm64.zip`, `eloterm-<version>-x64.zip` | What macOS updates download |
| `eloterm-setup-<version>-x64.exe` | Windows installer; updates itself |
| `latest-linux.yml`, `latest-mac.yml`, `latest.yml` | What installed copies read to find the new version |

## What each install does

| Install | On a new release |
| --- | --- |
| AppImage, macOS app, Windows installer | Downloads it in the background; **Restart to update** installs it (or the next quit does) |
| .deb | Says a new version exists and links to the release; the person installs it with their package manager |
| Development copy (`npm run electron:dev`) | Help → Check for Updates says updates apply to installed builds |

Sessions run in the Eloterm host, which keeps running through an update. When the window finds the host is an older
version, it offers **Restart background process**, which ends the sessions after asking.

## Signing

- macOS refuses to install an update into an unsigned app: sign and notarise the macOS build with an Apple Developer
  ID (electron-builder reads `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and
  `APPLE_TEAM_ID`).
- Windows updates work unsigned, but SmartScreen warns on every new version until the installer is signed.
- Linux packages are not signed; electron-updater checks each download against the SHA-512 in `latest-linux.yml`.
