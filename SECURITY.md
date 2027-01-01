# Security policy

English · [日本語](SECURITY.ja.md)

## Reporting a vulnerability

Please report security problems privately through [GitHub private vulnerability reporting](https://github.com/nicolas-webdev/nikothine/security/advisories/new). Do not open a public issue.

Include, as far as you can:

- The affected version (`nikothine --version`) and platform.
- What an attacker can do and what access they need.
- Steps to reproduce, or a proof of concept.
- Any fix you have in mind.

nikothine is maintained by volunteers. You can expect an acknowledgement and updates in the advisory thread as the report is investigated. Please give a reasonable amount of time for a fix before disclosing publicly. Credit is given in the advisory unless you prefer otherwise.

## Supported versions

Security fixes go into the latest release. Update with `nikothine update` or from the app.

| Version | Supported |
| --- | --- |
| 1.x (latest) | Yes |
| Earlier than 1.0 | No |

## Scope

In scope are the desktop app, the command-line tool, the installer and updater, and the gateway in `apps/gateway`. Examples:

- Reading or leaking secrets from agent settings, undo copies or gateway storage.
- A crafted skill, setup file, install link, repository or remote machine writing outside its intended place or running code.
- Bypassing the signature check on updates.
- Bypassing gateway permissions or approvals.

Out of scope:

- Vulnerabilities in the coding agents or third-party services themselves. Report those to their makers.
- A risky skill that the pattern-based safety check does not flag. The check is a hint, not a guarantee.
- Actions taken by an agent in a session you started, or by a command you chose to run.
- Attacks that already require running arbitrary code as your user.

Test only against your own machines, accounts and gateway deployments.

## How nikothine protects you

[Updates](docs/updates.md#how-updates-are-verified) are verified against a signed manifest before anything is installed. [Privacy](docs/privacy.md) lists what leaves your machine. [Architecture](docs/architecture.md) describes how changes are checked. The gateway's security model is in its [operator guide](apps/gateway/README.md#security-model).
