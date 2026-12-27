# Security policy

Deskterity runs AI agents that can change files and run commands on your computer, so security reports are taken seriously.

## Report a vulnerability

**Please do not open a public issue.** Use [GitHub's private report form](https://github.com/Spinouze/deskterity/security/advisories/new) instead. Only the maintainer can read it.

Tell us:

- what someone could do, and what they would need to do it;
- the steps to reproduce it;
- your version of Deskterity and your operating system.

Remove any key, password or private conversation from what you send.

This is a small project maintained in spare time. We will answer as soon as we can, tell you what we plan to do, and credit you in the fix if you wish.

## Supported versions

Only the latest version receives security fixes.

## What matters most

- An agent that does something its permission mode should have stopped
- A web page or an app that reaches Deskterity, another project or hidden files
- A phone, or another device, that gets in without being invited or does more than it should
- A key or a sign-in that is shown to an AI, a tool or a web page
- An imported configuration file that runs something without asking

The way Deskterity protects you is described in the manual, under [Security and privacy](docs/MANUAL.md#security-and-privacy).

Problems in Claude Code, Codex, Antigravity, Ollama or a tool you connected should be reported to their own makers.
