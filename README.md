# Deskterity

See your coding agents at work: each one has a desk, and its screen shows what it is really doing.

It runs **Claude Code**, **Codex**, **Gemini** (through Antigravity) and **open models** (Qwen, DeepSeek,
Mistral, Gemma, Llama, GPT-OSS and others, through Ollama or LM Studio) on your own computer.

If you write while the lead works, it is asked to answer briefly and carry on. Claude Code can move commands to the background, Codex can take a message during a turn, and ACP queues it for the next turn.

## Start

You need [Node.js](https://nodejs.org) 24 or later, and at least one of these programs, installed
and signed in: Claude Code, Codex, Antigravity CLI.

```
npm install
npm run dev
```

`node server/index.ts --open` starts it again and opens the page.

### With the Windows installer

`Deskterity-Setup-….exe` installs everything, Node.js included, for one person and without administrator rights. It
does not install the AIs: each person brings their own. To update, run the new installer; projects,
conversations and settings are kept, also when Deskterity is removed.

`npm run installer` makes it, in `release`, with [Inno Setup 6](https://jrsoftware.org/isinfo.php). It is not signed, so
Windows may show a warning. The library that talks with Claude Code belongs to Anthropic and is not in the
installer: when Claude Code is on the computer, Deskterity gets it from npm and checks that it is the exact expected file.

### In its own window

```
npm run app        # a window without tabs, with Edge, Chrome or Chromium
npm run shortcut   # Windows: puts the Deskterity icon on the desktop
```

Drag the lines between the zones to choose their sizes; double-click a line for the usual size.

Closing the window stops everything about ten seconds later. When agents are at work, Deskterity lets them finish
first; open it again to see them. An agent that needs your answer does not keep it running. The icon starts Deskterity
without a console: its messages are in `.deskterity/deskterity.log`. Make the icon again if you move the folder.

## Configuration

On the first start, Deskterity finds your AIs and writes the configuration for you. You can also choose
everything yourself, in the settings or in `config.yaml`, saved in `.deskterity` in your home folder:

```yaml
version: 1
choice: auto # auto: an AI for each kind of work, default: always the same
approvals: ask # ask, edits, auto or plan
effort: auto # auto, low, medium, high, xhigh, max or ultra: each model does its closest level
models: # provider/model, only "default" is required
  default: claude/sonnet
  review: codex/default
  quick: gemini/default
fallbacks: [claude, codex, gemini] # when an AI is missing or has no quota left
tools: # MCP tools
  notes:
    url: https://mcp.example.com/mcp
```

## Tools

In **Tools**, connect any MCP tool once: paste its address, its command or its block of settings. All
your AIs can then use it. Services that need an account show a sign-in link. Context7, DeepWiki, Hugging Face, Playwright, Notion and Linear are ready to connect in one click.

- Deskterity connects to the tools and lends them to the AIs, so your keys are not given to the AIs.
  They are saved in `accounts.json`, in your `.deskterity` folder and in clear text; do not share it.
  `config.yaml` only holds their names, such as `${NOTES_KEY}`.
- The tools of an imported file stay off until you switch them on, because a tool can run a program.
- The computer use module of Codex is switched off in Deskterity: agents do not take your mouse.
- You can also ask any AI, in your own words: "Connect Notes to Deskterity". It prepares the change with
  the built-in `deskterity` tool, you see the exact address or command, and you accept or refuse. When a
  key is needed, Deskterity asks you for it and does not give it to the AI.

## Images, videos and sounds

Every agent can have them made, whatever its brand and with or without a team. You choose who makes them in the settings, or in your request ("make the video with Kling"):

| Way                                                          | Makes                  | You pay with                                                                |
| ------------------------------------------------------------ | ---------------------- | --------------------------------------------------------------------------- |
| GPT or Gemini (Antigravity)                                  | images                 | your subscription                                                           |
| Gemini app                                                   | images, videos         | your subscription. Deskterity prepares the text and picks up the download   |
| LTX-2.5 on your computer                                     | videos with sound      | nothing: free, even without internet. It needs a large NVIDIA graphics card |
| Google key (Gemini API)                                      | images, videos         | each use, after your yes. Google AI Pro and Ultra include a monthly credit  |
| A connected service (Higgsfield, Kling, Runway, ElevenLabs…) | images, videos, sounds | your credits there                                                          |

**LTX-2.5 on your computer** is used first for videos when it is installed and you chose nobody else.

- **To install it:** Settings, "Images, videos and sounds", "Videos", then "LTX-2.5, free on your computer" and the install button. Choose a disk: Deskterity downloads [ComfyUI](https://github.com/comfyanonymous/ComfyUI) and the files of LTX-2.5 (53 GB), checks each of them, unpacks them and starts them once to be sure that they work. You can pause, close Deskterity or lose the internet: it goes on where it stopped. The same place removes everything it installed.
- It needs Windows, an NVIDIA graphics card with 16 GB of memory or more, a driver from version 580, and 66 GB of room. It was only tested with a card of 24 GB and a computer of 64 GB: with less, it may be slow or fail, and Deskterity tells you before you install it.
- You already have ComfyUI? Deskterity looks for it in `Deskterity\video-locale` on each drive and in `ComfyUI` of your user folder. Otherwise, choose "I already have ComfyUI" and give its folder. It is kept as `comfyui:` in `config.yaml`, and an imported file cannot change it, because Deskterity starts the program that it contains.
- It starts with the first video, one at a time, and leaves the card as soon as the video is done. Close your games first. A video lasts 15 seconds at most and can start from one picture.
- By installing it, you accept the [licence of LTX-2.5](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x). It is separate from the one of Deskterity: free, except for a company that earns 10 million dollars a year or more.

What the agents make appears on their screens and stays in the chat: files of the project, results of
MCP tools, and images made by the AIs themselves. Copies are kept in `.deskterity/media`, and removed
once no conversation shows them. Links given by a tool are only downloaded from public `https`
addresses.

## Projects

A project is a name and a folder. Type a request, and Deskterity makes the folder in
`Documents/Deskterity` (or in `DESKTERITY_PROJECTS`). You can also use a folder of yours. Renaming only
changes the name shown, and removing a project never deletes its files.

## AIs on your computer

Deskterity finds [Ollama](https://ollama.com/download) and LM Studio by itself, in Settings, "AI on your
computer". With Ollama, it advises a model for the memory of your computer and downloads it in one click.
No account is needed and there is no quota.

- Codex must be installed: it is the program that makes the model work. It runs with settings of its own,
  in `.deskterity/local`, without your ChatGPT account.
- The settings list the models of well-known makers that your computer can run, by size. The list is in
  `server/catalogue.ts`. Whether a model fits is estimated from its size, not measured.
- **Your own models:** what you made in Ollama or LM Studio appears by itself. "Add another model" takes any
  name of Ollama, or a Hugging Face address such as `hf.co/someone/model-GGUF`.
- A model that cannot use tools can still talk. It is marked "only talks", never touches your files and is
  never chosen in "Auto".
- **Very large models** (DeepSeek V4, Kimi K3, GLM 5…) do not fit on a computer. You can add them one by one:
  they run online at Ollama, with your own Ollama account, and may cost money. They are kept apart from
  the local ones, and Deskterity never chooses one by itself.
- Ollama gives a model little memory by default. Deskterity makes a copy named `deskterity-…` with more
  of it. The copy shares the files of the model, and is removed once you have removed the model.
- Any other server that speaks the Responses API of OpenAI works with `DESKTERITY_LOCAL_URL`.
- In "Auto", a local AI asks you what goes beyond the project folder: no other AI judges it.
- A local AI cannot see images yet, only make them.
- The model stays on your computer. The commands and the tools that you allow may still use the internet.

## Voice

- **Speak:** the microphone turns your voice into text, in the language of the page (French or English). You
  read it again and send it yourself: nothing leaves on its own.
- **Listen:** each answer has a "Listen" button. The loudspeaker next to the message box reads every new answer,
  and tells you when an agent waits for you. Code and addresses are not read.
- **Talk to the agents:** this button opens a conversation without the keyboard. Your sentence is sent after two
  seconds of silence, without a check; the answer is read aloud, then the microphone opens again. Name an
  agent to reach it ("ask Claude to…"), ask "where is Gemini?", or say "stop the conversation". Approvals always
  need a click: a word misheard approves nothing. The microphone closes after three minutes of silence.
- Recent browsers can write your voice on your computer, after one download of the language. Otherwise the
  browser sends it to its own online service, only if you accept. You can change your mind in the settings.
- **Voices:** you choose a French and an English voice in the settings, among all those of your browser. The voices of
  your computer read by default. Online voices sound better, mostly in Microsoft Edge, but the browser sends the
  text to its own service: Deskterity asks you first. Without the internet, a voice of the computer goes on.
- **Natural voices without the internet:** an optional download (0.7 GB for French, 0.2 GB for English). They are
  [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) by Kyutai: program under MIT, voices under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Nothing leaves your computer.
- Deskterity never records or keeps your voice.
- Dictation depends on the browser: use Chrome or Edge if the microphone does not work in yours.

## Permissions

| Mode                | What happens                                                    |
| ------------------- | --------------------------------------------------------------- |
| Work freely         | Does all its work in the project without asking. The usual one  |
| Edit without asking | Changes the files of the project, asks for the rest             |
| Ask before acting   | Asks before changing a file or running a command                |
| Suggest a plan      | Reads and suggests, changes nothing                             |
| Allow everything    | Never asks (the "bypass" of Claude Code, Codex and Antigravity) |

"Allow everything" is never the default and must be confirmed. An imported file or an AI cannot turn it
on. Even then, changes to the settings of Deskterity made with its own tool are shown to you first.

Reading is free in every mode: the project, web searches and public web pages. Private addresses, unusual ports and very long links are still asked.

A request says in plain words what the agent wants to do ("I want to delete files"), what else it does, and whether it concerns files outside of the project. The exact command is one click away, and open from the start when Deskterity does not know it: `web/explain.ts` only reads its words, and never decides anything.

With "Work freely", each AI works inside its own limits: Codex, Antigravity and the local AIs run commands in a closed space of the system, that only writes in the project, and Claude Code checks each risky command by itself. What an AI is not sure about is avoided or asked. When Claude Code wants to change something outside of the project, Deskterity always asks you (`server/outside.ts`): it recognises the usual commands, not a program that hides what it does. Antigravity may add a new file elsewhere, but asks before it changes or erases one. Deskterity does not pass on the questions about commands that only look at the project (`server/only-reads.ts`) or that are ordinary work on it, like running its tests or keeping the work in Git (`server/usual.ts`). It says yes only when it knows every word of the command. Sending the work elsewhere, erasing more than one file by its name, and new packages are never on that list.

Tired of answering? Choose **Stop asking me** in any request: from then on the whole team works freely, without stopping its work. Payments and changes of the settings are always asked.

## How the AI is chosen

- `auto` guesses the kind of work from the words of your request, on your computer, without any AI.
  The choice is shown before you start, and you can change it.
- A fallback is chosen when a conversation starts.
- **A quota runs out during the work:** the chat says when it comes back and offers two ways: go on now with another AI, which receives what was said, or resume by itself at that hour. Leave the computer on; the window can be closed. In the settings (`whenEmpty: ask | wait | relay`), it can be decided in advance. After three tries in a row, Deskterity stops and asks.
- The AI can change at any time, from the menu at the top, even from Claude to GPT or Gemini. The new one receives what was said, within a limit, and an AI that comes back finds its own memory again. During the work, the choice waits for the message after it.
- **Auto** is in this menu too: each new request goes to the best AI for it. A short word like "yes, go on" stays with the one who is there, and nobody leaves the team.

## Teams

A new request opens on the workshop, with your AIs at their desks. Several brands can work together: for example Claude leads, GPT writes the code and makes the images, Gemini reviews, your local AI does the small tasks and Kling makes the videos. Choose who builds the team:

- **Auto:** the team sits down while you write. Deskterity finds the kinds of work in your words, on your computer and without any quota, then calls the best AI for each one from your settings. The best one for the main work leads and does it itself. A simple request only needs one AI. An AI with less than 10 % of its quota left gives its place to the next one.
- **An AI:** it studies your request, the qualities of your AIs and their quota, and gives a reason for each role. It takes less than a minute and uses a little quota.
- **You:** it begins with the team that you see, or with the one that you kept.
- **A single AI:** a click on a desk chooses it.

Click a desk to change the AI, its model or its level of effort. Nothing starts without you. In the chat, the answer keeps who worked for it and what each one was asked to do. When somebody is there for the review, new or widely changed files are always checked: if the lead forgets it, Deskterity asks for it once. In an open conversation, **Team** changes who does what for the next message: those who stay keep what they remember, and another AI can take the lead.

- **Roles:** plans, code, design, writing, images, videos, voice and music, 3D objects, research, testing, review and small tasks. Add or remove any of them. Each one has its own model and its own level of effort.
- **An AI or a tool:** a role can go to any connected MCP tool instead of an AI. A light model of the lead then uses the tool, and nobody else in the team can.
- **Images, videos and sounds:** GPT and Gemini make images by themselves, with your subscription. LTX-2.5 on your computer, Google (app or key) and services like Higgsfield, Kling, Runway or ElevenLabs can take these roles too.
- The lead receives your request and calls the others when it needs them. Each one has its own desk, colour and screen. Their questions appear in the same place.
- Everybody follows the permissions of the conversation. For each request, the lead makes at most ten calls, or two for each teammate in a larger team.
- Paid online models are never proposed, unless you put them in the team yourself.
- **Keep this team** saves it in `config.yaml`:

```yaml
team:
  lead: claude/opus@high # provider/model, and a level of effort if you want
  code: codex/default
  image: codex/default
  video: tool/kling # a connected tool
```

The roles are `plan`, `code`, `design`, `write`, `image`, `video`, `sound`, `3d`, `search`, `test`, `review` and `quick`.

- Two teammates share the same folder. The lead is told never to let them change the same file at once, but Deskterity does not lock files.

## Live web pages

When an agent makes a web page, it appears on the screen of that agent and changes while the work goes on. Click the desk to see it large and to try it.

- Each project has a secret local address of its own. A page can reach neither Deskterity, nor another project, nor hidden files such as `.env`.
- Internet is off for these pages. When a page needs it, a button lets you allow it, until you leave the page. It could then send what it reads in the project folder.
- Projects that need a program to be seen (React sources, for example) are shown as apps, see below.

## Live apps

An app with its own server (Vite, Next, React, Vue, Flask, Node...) runs on the screen of the agent that started it. You can use it there while the agent works on it.

- The agent starts it with the tool `start_app` of Deskterity, which asks you first, like any command. With "Work freely", the usual commands of a project (`npm run dev`, `python app.py`...) start without a question.
- Changes appear by themselves when the app follows them, as most development servers do. Otherwise Deskterity loads the page again after each change.
- **Stop** ends the app and all that it started. **Start again** brings it back, also after Deskterity was closed. When it fails, one click asks the agent to repair it.
- One app for each conversation, three at the same time. They stop with Deskterity, even if it is cut in the middle of its work.
- The app has a secret local address of its own, only shown inside Deskterity, and closed to the other websites. Unlike the simple pages, it has the internet: its program already runs on your computer with your rights, like every command that you accept.

## Workshop

- **See the workshop**: each agent at its desk. The lead has a board with the work of each teammate. The bar under a desk only appears when the agent keeps a list of steps.
- **See all the screens**: only the screens, larger.
- **Searches**: a map ties the words to the files where they were found.
- **Timeline** (expert mode): when each agent worked, from the real start and end of each action.
- Under 40 % of quota an AI looks tired, and under 10 % exhausted.

## Terminal

- **Terminal**, at the bottom of the list or with **Alt+T**, opens a real console in the folder of the project: PowerShell, CMD, Git Bash or WSL on Windows (chosen in expert mode), and your usual shell elsewhere.
- Several stay open side by side, and each project finds its own again. A green dot tells that a program runs there.
- **Show to the AI** joins what you selected, or else the last lines, to your message as a file. No AI sees a console before that, and none can type in it.
- A text of several lines is only pasted after a question, because each line runs at once.
- A console stays open when the page is loaded again. It stops with Deskterity, with all that runs in it. An update of the test version waits for the end of these programs.
- It is made with [xterm.js](https://github.com/xtermjs/xterm.js) and [node-pty](https://github.com/microsoft/node-pty) (`server/terminals.ts`, `web/console.ts`).

## Versions

A version keeps the whole project as it is at one moment. It is a commit of [Git](https://git-scm.com), which must be installed: the same history as in any other tool.

- **Versions**, at the bottom of the list or with **Alt+G**, shows what changed line by line. Choose the files, say what changes, and save. **Write with the AI** lets a light model of a connected AI propose these words.
- A file that may hold a key or a password is left out until you choose it yourself, and is not shown to the AI that writes the words. **Never keep** adds a file to `.gitignore`.
- **Put back as before** takes the changes of a file away. They stay aside, and **Bring the changes back** returns them as long as no other version was saved.
- **Come back to this version** gives the files of an older version again, as changes to save or not. The last version can be undone while it was not sent.
- **Send** and **Get** exchange the versions with GitHub, GitLab or any other address. The sign-in is the one of Git on your computer: Deskterity never sees it. On GitHub, a branch can be proposed from the same menu.
- When both sides changed the same lines, nothing is modified, and an AI can be asked to join them. Deskterity never overwrites what is online.
- Nothing touches the files of a project while an agent works there.
- A phone can look, save and send. The rest is done in front of the computer.

## Separate copies

Two agents that work in the same folder change the same files. A conversation can have a copy of the project instead: a [worktree](https://git-scm.com/docs/git-worktree) of Git, on a branch of its own, `deskterity/` and the words of the request.

- **Where to work**, under a new request, says where. By default, a copy is taken when an agent already works in the project. Settings, "During the work" (`copies: busy`, `always` or `never` in `config.yaml`) changes that.
- A copy starts from the last saved version: the project needs at least one. The changes that are not saved are not in the copy, and the page says how many there are. The `.env` files come along, and what the project lists in `.worktreeinclude`. Installed packages do not: the agent installs them when it needs them.
- **Add to the project** saves all the work of the copy as a version and joins it to the current branch of the project. Nothing is overwritten: when both sides changed the same lines, or when the project has unsaved changes in these files, the project stays as it is and the page says why. **Ask the agent** lets the agent of the conversation join both works, in its copy.
- A file that looks like a password is never added by itself.
- **Go back to the project**, in "Manage", takes the copy away: what was not added stays in its branch. **Throw the copy away** loses it for good, and asks first.
- When a conversation is deleted, its copy goes away ten minutes later, and its work stays in the branch.
- The copies are in `~/.deskterity/copies`, or in `.deskterity-copies` beside the project when it is on another disk.

## 3D objects

An object saved in the project as `.glb`, `.stl` or `.obj` appears on the screen of its maker and in the chat. Drag to turn it, scroll to zoom. `.obj` objects are shown without their colors. `.glb` files compressed with Draco, Meshopt or KTX2 are not shown yet: save them and open them in a 3D program.

## Speaking to one agent of a team

Choose who receives your message next to the text field, or click a desk, then **Talk to this agent**. The answer comes in the chat, with the face and the name of the one who speaks, and the lead is told about it with your next message. A teammate at work must finish first.

## Style of the answers

Every AI receives the same instruction to structure its answers: the result first, then short parts and lists. Choose the style at the top of a conversation or in the settings: clear, short, detailed or step by step (`answers: balanced | short | detailed | steps`). Headings, lists and tables look the same for all the brands. Small local models may follow the instruction less closely.

## Your instructions

- **For every AI:** what you write in Settings, "Instructions" (`wishes` in `config.yaml`) is given to all of them, in every project.
- **For one project:** write it in "Manage the project". The file `AGENTS.md`, `CLAUDE.md` or `GEMINI.md` at the top of the folder is also given to every brand, the first one found, unless you switch it off (`notes: false`).
- These are requests, not locks: only the permissions really stop an agent.

## Writing

- **Files:** join them with the paper clip, paste them or drop them on the page. A very long text that you paste becomes a file by itself.
- **`@`** then some letters shows the files of the project. Enter puts the name in your message.
- What you were writing in each conversation is kept until you send it.
- **Change a message** and send it again: here, or in a copy of the conversation. You choose whether the files go back too.

## Going back

Before each request, Deskterity remembers what the files of the project hold. Under an answer, "3 files changed" shows every change, line by line, and puts one file or all of them back. You can change your mind right after.

- It needs neither Git nor any knowledge of it. The copies stay in `.deskterity`. `history: false` stops it.
- Tool folders such as `node_modules` are left out, and very large files or projects are not kept whole. What cannot come back is said before you press.
- Only files of the project come back: not a message sent, a database or a file changed elsewhere.

## Finding your way

- **Ctrl+K** (Cmd+K on a Mac) searches in the actions, the projects and every word of every conversation. All the shortcuts are in the settings.
- **Pin** a conversation at the top, **archive** it, **duplicate** it or **export** it as a Markdown file, from "Manage". A deletion can be undone for a moment.
- **Schedule** a request: write it as usual, then "Schedule" beside the start button. It leaves once, every day, on some days or every few hours, and comes in the list like any conversation (`server/schedule.ts`, saved in `scheduled.json`). When Auto chose who works, it chooses again at each start. The computer must be on and Deskterity must be running, with or without its window: it stays in the background while a request is planned. "Start Deskterity with Windows" does it without a window (`server/startup.ts`, a shortcut in the startup folder of the person); it then stops after two minutes when nothing is planned. A start missed by less than a day is made up for once; a later one is only told. A request never starts again while its former work is not over, and an answer that was read is archived at the next start.
- **Import** the conversations that you had with Claude Code and Codex in other apps, such as T3 Code: "Import conversations" in the settings, or Ctrl+K. You choose which ones. Their files are only read (`server/imports.ts`). When you go on, the AI works in a copy of its own record, so that the first app keeps its conversation as it was. The first message makes the AI read all that it remembers again: "Only read the end again" uses less quota.
- **Open** a changed file in VS Code, Cursor, Windsurf, Zed or in its folder, as in your settings. Deskterity never launches a file with its own program: a script written by an AI would run.

## Long conversations

An AI only keeps a certain length in mind. When a conversation is full at the chosen level (`summary: 30` to `90`, in percent, 70 by default), Deskterity asks the AI for a summary before the next message, with the own command of each program. All the messages stay visible. A summary uses a little quota and may lose details. With `summary: off`, each program decides alone. "Manage" shows the length of a conversation and makes a summary at once.

Only the end of a long conversation is drawn at first. The rest comes when you scroll up, and the search finds it all.

During one very long request, only the program itself can make a summary. A percentage of Claude counts from 400,000 tokens, the size that Claude Code uses with its largest models. Set `CLAUDE_CODE_AUTO_COMPACT_WINDOW` before starting Deskterity to change it.

## During the work

- **Notifications** tell when an agent is done or waits for an answer, only when the window is not in front. They stay off until you allow them.
- **Resume** (`resume: true`, on by default) goes on with the work that was cut when Deskterity or the computer stopped. The AI first looks at what is already done. After a day, or after three times in a row, Deskterity waits for your click instead.
- **Awake** (`awake: true`) keeps the computer from sleeping while an agent works, on Windows and macOS. Closing a laptop still puts it to sleep.
- **Sounds**: a few notes when an agent is done or waits for you. Off at first.
- **Agents shown**: in the workshop, show all the agents, those at work, those that wait for you, or those at rest.

## From your phone

"Settings", then "Phone": turn the access on, scan the code with the camera of the phone, and its browser opens Deskterity.

- **At home**, the phone must be on the same Wi-Fi as the computer. There is nothing to install.
- **Anywhere** goes through [Tailscale](https://tailscale.com), free for personal use. Its part for the computer is already in Deskterity: click "Sign in". On the phone, install the Tailscale app and sign in with the same account. The first connection can take two minutes. After about six months, Tailscale may ask you to sign in again.
- Only one of the two is open at a time. When you change, scan a new code.
- A small screen shows one thing at a time: the discussion, with the agents on one line. Touch that line to see the workshop.
- From the phone: read the conversations, start a request, answer the agents and their permission requests, stop them, schedule, undo changes.
- Only on the computer: settings, tools, instructions, opening a folder of the computer, the "Allow everything" mode, live pages, dictation with the microphone button and notifications.
- The computer must be on and awake.
- "Remove" cuts a phone off at once. When the address of the computer changes, scan a new code.

## Usage

**Your quotas** has one card for each AI:

- What is left of the five hours and of the week, and what it is worth: the work done since the quota began, at the public price of each model, divided by the part of the quota that it took. Under 3 %, nothing is shown: it would only be a guess.
- The last 30 days, with the API and with your subscription, and the difference. Choose your plan, or type what you pay (`plans:` in the file, in US dollars a month).
- Claude Code and Codex count all their work on this computer, in every app. Gemini keeps no such count: only the work done in Deskterity is known. The work done on a website or on another computer is never counted, so the real value of a quota can be higher.

**In Deskterity** shows a conversation, a project or everything, for each AI and each model:

- **With the API**: the whole work at the public prices. A model without a known price is named instead of a guess.
- **To pay**: what your API keys will be billed, as an estimate. The rest is part of your subscriptions.
- **Tokens**: read, read again from the cache, and written.
- **Quota used**: the part of the five hour quota that a conversation took. Work done elsewhere at the same time may add to it.

## Layout

"Layout" shows a small plan of the window: drag the projects, the messages or the agents to any side, or choose one of the six drawn layouts. The lines between the zones change their sizes, and the desks grow to fill the room that they get (`web/fit.ts`). The conversation takes the whole width too: on a large window, the images sit side by side. A narrow window keeps one column.

A conversation can be dragged to another project of the list, or moved from "Manage". The AI keeps its memory and works in the new folder. The files made before stay where they are.

## Test version

For people who develop Deskterity. `npm run live:shortcut` makes the icon "Deskterity test", and `npm run live` gives it the current state of the code. The open window then changes by itself, once no agent is working. It has its own copy of the data, in `~/.deskterity-test`, and runs next to the installed version.

## Reading the chat

Your words are on the right, in a light bubble. Each answer is a sheet with the face, the name and the job of the agent. The sheet tells the work in its order: what the agent says, what it did before the next sentence ("8 commands, 1 file read"), and the pictures that it looked at. Open a line to see each action, with the colour of who did it, then the command, the result or the lines that changed. While the agents work, the last actions stay in sight, and the end of the sheet says what each one does and thinks now, when its AI tells it. A finished answer opens at its last words. A request for permission takes the place of the message to write, and the discussion stays in sight. Enter sends, Shift+Enter goes to the next line.

Yellow has one meaning everywhere: the main thing to press, or something that waits for you.

## Characters and themes

In the settings, choose the characters (office team or Christmas elves) and the theme (graphite, paper, forest or Christmas). In December, Deskterity offers the elves once. The pose always tells the real state, and the clothes keep the colour of the AI. The theme can follow the one of the computer, the text has four sizes, and "Keep everything still" stops all the movements. The system setting that reduces motion is respected.

## What is real

- Agents, helpers, files, commands, questions, permission requests and quotas come from the programs.
- Tokens, quotas and the kind of account come from the programs. Prices are estimates at the public price of each model (`shared/prices.ts`), not an invoice.
- Everything else is what really happens.

## Safety

- The server only listens on `127.0.0.1`, and only accepts the page opened with the key of its launch.
- The access from a phone is off until you turn it on. It is a second door (`server/phones.ts`, port 5317).
  A code works once, for ten minutes. Each phone then has its own secret, of which only a fingerprint is saved.
  A phone may only send the messages listed in `server/rights.ts`: it cannot widen its own permissions, nor read keys or settings.
- A console can do everything that you can: it only opens in front of the computer, in the folder of a project that is in the list. A phone can neither open one nor see what is written there.
- To look at the versions of a project starts no program that this project chose. To save and send runs its own checks (hooks), as Git does everywhere. A `git.exe` lying in a project is never started (`server/git-program.ts`).
- At home, that door answers the devices of the same network, and the page is not encrypted between the phone and the computer: only use it on a Wi-Fi you trust.
- Anywhere, nothing listens on the network, and nothing is public on the internet. A small program (`anywhere`, in Go) joins your private Tailscale network, encrypted from end to end, and only leads to the door of the phones.
  - It turns away every device that you did not sign in yourself, before Deskterity hears of it: other people of a shared account, devices lent to you, servers.
  - It is built without the parts of Tailscale that can make a computer public, listen on the local network, send journals, change files or obey a remote administrator. It does not build with them.
  - Its identity is in `.deskterity/anywhere`. "Disconnect" makes it worthless, then deletes it.
  - Whoever takes your Tailscale account could knock at the door, but still needs a code shown on your computer: protect that account with two-step verification.
  - The fixes of Tailscale arrive with the updates of Deskterity.
- By default, an agent works freely in the folder of its project, and not elsewhere (see Permissions).
  "Always allow" lasts for one conversation. In the other modes, each program applies its own rules.
- Claude Code settings in the project folder are not loaded, so a folder cannot give itself permissions.
  Its `AGENTS.md` or `CLAUDE.md` is given to the AIs as advice of the project, never as a permission.
- The keys of your tools, and the address of the page while Deskterity runs, are files in clear text in `.deskterity`.
  Another program that runs under your account could read them, as with most tools for developers.
- A damaged file is never written over: it is kept under another name, and Deskterity tells you.
- Conversations are saved on your computer, in `.deskterity` in your home folder. Deskterity itself
  only talks to the tools you connect and to the links of the media they give; each AI program talks to
  its own service as usual. Once a week at most, or once a day when a new model has no price, it also reads the
  public list of prices of [models.dev](https://models.dev), without sending anything about you or your work.
- To count your quotas in money, Deskterity reads the numbers of tokens in the files of Claude Code and Codex
  (`server/spending.ts`). It keeps none of their text, and never changes these files.

## Code

| Folder     | Role                                                             |
| ---------- | ---------------------------------------------------------------- |
| `shared`   | Messages between the page and the server, checked on arrival     |
| `server`   | Runs the AIs (`drivers`), follows their work, saves everything   |
| `web`      | The page: workshop, screens, questions, chat, French and English |
| `anywhere` | The private access from anywhere (Go), started by the server     |
| `tests`    | Automatic tests                                                  |

`npm run check` verifies types, runs the tests and builds the page. With [Go](https://go.dev/dl), `npm run anywhere`
builds the program of the private access, and `npm run anywhere:test` tests it on a network of its own. Without that program, "Anywhere" is not offered.

| Variable                | Use                                                      |
| ----------------------- | -------------------------------------------------------- |
| `DESKTERITY_CLAUDE`     | Path of Claude Code, when it is not found                |
| `DESKTERITY_CODEX`      | Path of Codex, when it is not found                      |
| `DESKTERITY_GEMINI`     | Path of Antigravity (`agy`), when it is not found        |
| `DESKTERITY_PORT`       | Local port, 4317 by default                              |
| `DESKTERITY_HOME`       | Where conversations are saved                            |
| `DESKTERITY_OLLAMA`     | Address of Ollama, `http://127.0.0.1:11434` by default   |
| `DESKTERITY_LMSTUDIO`   | Address of LM Studio, `http://127.0.0.1:1234` by default |
| `DESKTERITY_LOCAL_URL`  | Address of another local server                          |
| `DESKTERITY_PROJECTS`   | Where new projects are created                           |
| `DESKTERITY_MAX_BUDGET` | Estimated dollars after which a Claude agent must stop   |

## Your accounts

Deskterity starts the programs that you installed and signed in to yourself. It has no login of its
own, and never reads or stores the credentials of these programs. The keys and logins of the tools you
connect are another matter: they stay on your computer, as explained in Tools.

These programs keep the conversations too. The apps of their makers may list them: ChatGPT and Claude
Code then show the title that they have in Deskterity. Deleting one in Deskterity leaves it there.

Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) do not let other products
offer claude.ai login, or route requests through a subscription on behalf of their users. They do not
clearly settle the case of a local app like this one. An API key is the method they recommend to
developers. One person reported losing their access to Antigravity after using it
through another tool. Deskterity starts the official program of Google instead of taking its place, but nobody can promise that it makes a
difference: Gemini here is at your own risk.

### Several accounts for one AI

Settings, "My AIs", "Add an account": the official program of Claude Code or Codex signs in by itself, in a console
that Deskterity shows. Deskterity never sees the password. The account you already had stays where it is; each other
one has a folder of its own in `.deskterity/ai-accounts`, with its sign-in: do not share it. New conversations take the
account you selected, and each conversation can change it next to the model: the new account receives what was said.
Quotas and costs are shown for each account.

Deskterity never changes accounts by itself, not even when a quota is empty. Gemini only has one: the Antigravity CLI
keeps a single sign-in per computer.

Deskterity is an independent project, not affiliated with Anthropic, OpenAI or Google. MIT license.
