<p align="center"><img src="web/logo.svg" width="80" alt=""></p>
<h1 align="center">Deskterity</h1>
<p align="center"><b>Watch your AI agents work.</b><br>Each one has a desk, and its screen shows what it is really doing.</p>

![Four agents at their desks: the lead, one that codes, one that designs a web page, and one that runs the checks](docs/images/workshop.jpg)

You ask for something in your own words. Deskterity gives each part of the work to an AI that suits it, and you see at a glance who is writing, who is drawing, who is checking, and who needs you.

Claude, GPT, Gemini and open models on your own computer work together in the same team.

## You choose who does what

Let Deskterity choose, let an AI build the team, or pick each one yourself: code, design, images, videos, review and more.

![A new request, with a team of five AIs chosen one by one](docs/images/team.jpg)

## You always know what is going on

| They raise a hand when they need you                                                              | You can see every screen at once                                        |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| ![The designer asks which mood to give to the page, with three choices](docs/images/question.jpg) | ![The screens of the four agents side by side](docs/images/screens.jpg) |
| Click an answer, or write your own.                                                               | Code, commands and web pages appear while they are being made.          |

_The app is real. The project, the conversation and the quotas in these pictures are examples._

## And also

- **[Images, videos and sounds](docs/MANUAL.md#images-videos-and-sounds)**, made by the AI or the tool that you prefer.
- **[Your own tools](docs/MANUAL.md#tools)**: connect any MCP server once, and every AI can use it.
- **[Going back](docs/MANUAL.md#going-back)** to how your files were before a request.
- **[Several accounts](docs/MANUAL.md#several-accounts-for-one-ai)** for Claude and GPT, with what is left of each quota.
- **[From your phone](docs/MANUAL.md#from-your-phone)**: follow the work and answer, while the computer does it.
- **[Free and local models](docs/MANUAL.md#ais-on-your-computer)**, through Ollama or LM Studio.

The interface is in English and in French.

## Try it

You need [Node.js](https://nodejs.org) 24 or later, and at least one of these, installed and signed in: [Claude Code](https://code.claude.com/docs), [Codex](https://developers.openai.com/codex), Antigravity CLI (Gemini) or [Ollama](https://ollama.com).

```
git clone https://github.com/Spinouze/deskterity.git
cd deskterity
npm install
npm run app
```

Without Git, click the green "Code" button at the top of this page, then "Download ZIP", and type the last two lines in the folder.

Deskterity opens in its own window, finds your AIs and helps you with the first choices. The [manual](docs/MANUAL.md) explains the rest.

## Good to know

- Deskterity is young. It was made and tried on Windows 11. Nobody has tried it on macOS or Linux yet.
- The agents really change files. You choose [what they may do](docs/MANUAL.md#permissions) without asking you.
- It adds no subscription. Each AI uses the account or the key that you already have, with its own limits and rules: read [Your accounts](docs/MANUAL.md#your-accounts) first, above all for Gemini.
- Your conversations stay on your computer. Each AI still sends what it needs to its own service.

## Take part

Something is broken, or hard to understand? [Open an issue](https://github.com/Spinouze/deskterity/issues) and tell what you were trying to do.

Deskterity is an independent project, made with the help of Claude and inspired by [T3 Code](https://github.com/pingdotgg/t3code) and [Oh My Pi](https://github.com/can1357/oh-my-pi). It is not affiliated with them, nor with the makers of the AIs. Their names belong to them.

[MIT license](LICENSE)
