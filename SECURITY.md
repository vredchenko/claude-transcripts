# Security policy

## Reporting a vulnerability

Report it privately, through GitHub:
**[Report a vulnerability](https://github.com/vredchenko/claude-transcripts/security/advisories/new)**
(the repository's *Security* tab → *Report a vulnerability*). Please don't open a public
issue or pull request for something exploitable.

A useful report says:

- the version (`claude-transcripts --version`, or the image tag) and how it was installed:
  the CLI binary, the app image, the omnibus image, or from source;
- what an attacker needs to start with, and what they end up able to do;
- the steps to reproduce it.

What happens next: the report is acknowledged, then either fixed or answered with why it
falls outside the model described below. A fix ships in a new release, with a published
advisory that credits you unless you'd rather it didn't. Please allow 90 days from your
report before disclosing the details yourself, or until the fixed release is out,
whichever comes first.

## Supported versions

Only the latest release gets fixes. Every component is versioned together — one tag
covers the hook, CLI, webapi, web UI and images
([ADR 0023](docs/design/decisions/0023-lockstep-versioning-and-combined-image.md)) — and
nothing is backported, so the fix for any of them is "upgrade to the latest release".

## What the project does and does not defend against

Claude Transcripts is built, for now, for **one user on one trusted machine**
([ADR 0015](docs/design/decisions/0015-tiered-architecture.md)). That shapes what counts
as a vulnerability.

**By design, and not a vulnerability:**

- **The webapi has no authentication.** Whoever can reach it can read and write the whole
  history. The bundled stack publishes it on `127.0.0.1` only.
- **The bundled backing services run without credentials** where they allow it, also on
  localhost only
  ([ADR 0020](docs/design/decisions/0020-bundled-services-default-no-auth.md)).
- **Anything that needs the instance to have been exposed to a network first.** Putting
  it behind a proxy, or on an interface other than loopback, is a deployment decision
  whose access control is the operator's to add
  ([putting HTTPS in front of it](docs/operate/https.md)).
- **Recorded history can contain secrets.** A session records what passes through it, so
  a credential printed by a tool call is stored, indexed and exported with everything
  else. There is no detection or scrubbing yet
  ([design notes](docs/design/secrets.md)). Treat the stores, their backups and any
  exported bundle as sensitive.

**Worth reporting** — anything that breaks that model without the operator having
weakened it, for example:

- a web page the user visits reading from or writing to their local instance;
- content inside a recorded transcript — which is untrusted text: tool output, fetched
  pages — running as script in the web UI, or as a command in the hook or CLI;
- a request that reads or writes files outside what the webapi is meant to serve, or that
  writes through the read-only `/api/couch` and `/api/s3` proxies;
- a default that binds a service beyond localhost, or ships a credential;
- a way to make `install.sh`, a release binary, a published image or the Claude Code
  plugin deliver something other than what the release built.

If you're unsure which side of the line something falls on, report it privately anyway.

## Verifying a download

Release binaries are published with a `.sha256` each;
[the installation guide](docs/start/installation.md) shows how to check one. Published
images are scanned before they are pushed, and the publish fails on a HIGH or CRITICAL
finding that has a fix.
