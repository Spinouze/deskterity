<p align="center"><img src="web/logo.svg" width="80" alt=""></p>
<h1 align="center">Deskterity</h1>
<p align="center"><b>Watch your AI agents work.</b><br>Each one has its own desk, and its screen shows what it is really doing.</p>
<p align="center"><a href="https://github.com/Spinouze/deskterity/actions/workflows/tests.yml"><img src="https://github.com/Spinouze/deskterity/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests"></a></p>

![Four agents at their desks: a lead, a coder, a designer working on a web page, and one running checks](docs/images/workshop.jpg)

Describe what you want in your own words. Deskterity gives each part of the work to an AI that suits it, and you can see at a glance who is writing, who is drawing, who is checking, and who needs you.

Claude, GPT, Gemini and open models running on your own computer can all work on the same team.

## Choose who does what

Let Deskterity decide, ask an AI to build the team, or pick each member yourself: code, design, images, videos, review and more.

![A new request, with a team of five AIs picked one by one](docs/images/team.jpg)

## Always know what is going on

| Agents raise a hand when they need you                                         | See every screen at once                                          |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| ![The designer asks which mood the page should have](docs/images/question.jpg) | ![The four agents' screens side by side](docs/images/screens.jpg) |
| Click an answer, or write your own.                                            | Watch code, commands and web pages appear as they are made.       |

_These are screenshots of the real app. The project, the conversation and the quotas are examples._

## Features

- **[Images, videos and sounds](docs/MANUAL.md#images-videos-and-sounds)**, made by the AI or service of your choice
- **[MCP tools](docs/MANUAL.md#tools):** connect a server once, and every AI can use it
- **[Live previews](docs/MANUAL.md#live-pages-and-apps)** of the web pages and apps your agents are building
- **[Undo](docs/MANUAL.md#going-back):** restore your files as they were before a request, without Git
- **[Quotas and costs](docs/MANUAL.md#usage)** for every AI, with [several accounts](docs/MANUAL.md#several-accounts-for-one-ai) for Claude and GPT
- **[Phone access](docs/MANUAL.md#from-your-phone):** follow the work and answer your agents
- **[Local models](docs/MANUAL.md#ais-on-your-computer)** through Ollama or LM Studio, with no account and no quota

The interface is available in English and French.

## Getting started

You need [Node.js](https://nodejs.org) 24 or later, and at least one of these AIs. If you have none yet, Deskterity helps you install one and sign in:

- [Claude Code](https://code.claude.com/docs)
- [Codex](https://developers.openai.com/codex), also needed to run local models
- Antigravity CLI, for Gemini

Then run:

```
git clone https://github.com/Spinouze/deskterity.git
cd deskterity
npm install
npm run app
```

Don't have Git? Click the green **Code** button at the top of this page, choose **Download ZIP**, extract it, and run the last two commands in that folder.

Deskterity opens in its own window, finds your AIs and guides you through the first choices. The [manual](docs/MANUAL.md) covers everything else.

## Before you start

- **This is an early version.** It is developed and tested on Windows 11. It has not been tried on macOS or Linux yet.
- **Agents really change your files.** You decide [what they can do](docs/MANUAL.md#permissions) without asking.
- **No AI is included.** Each one uses your own account or API key, with its own limits and terms. Please read [Your accounts](docs/MANUAL.md#your-accounts) first, especially if you plan to use Gemini.
- **Your conversations are saved on your computer.** Each AI still sends what it needs to its own service.

## Contributing

Found a bug, or something that is hard to understand? [Open an issue](https://github.com/Spinouze/deskterity/issues/new/choose) and tell us what you were trying to do. To work on the code, read [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, read [SECURITY.md](SECURITY.md).

## Credits

Deskterity is an independent project, built with the help of Claude and inspired by [T3 Code](https://github.com/pingdotgg/t3code) and [Oh My Pi](https://github.com/can1357/oh-my-pi). It is not affiliated with these projects, or with Anthropic, OpenAI, Google or any other company mentioned here. All product names belong to their owners.

Released under the [MIT license](LICENSE).
