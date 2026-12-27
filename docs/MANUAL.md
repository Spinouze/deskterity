# Deskterity manual

Everything Deskterity does, in detail. New here? Start with the [front page](../README.md).

**Get started:**
[Install](#install),
[Window and shortcut](#window-and-shortcut),
[Windows installer](#windows-installer),
[Your accounts](#your-accounts),
[Several accounts](#several-accounts-for-one-ai)

**Choose who works:**
[How an AI is chosen](#how-an-ai-is-chosen),
[Teams](#teams),
[Permissions](#permissions),
[AIs on your computer](#ais-on-your-computer),
[Tools](#tools),
[Images, videos and sounds](#images-videos-and-sounds)

**Work with your agents:**
[Projects](#projects),
[Workshop](#workshop),
[Chat](#chat),
[Live pages and apps](#live-pages-and-apps),
[3D objects](#3d-objects),
[Voice](#voice),
[Going back](#going-back),
[Versions](#versions),
[Separate copies](#separate-copies),
[Terminal](#terminal),
[Finding your way](#finding-your-way),
[Schedule](#schedule),
[While agents work](#while-agents-work),
[From your phone](#from-your-phone),
[Usage](#usage),
[Look and layout](#look-and-layout)

**Reference:**
[Configuration file](#configuration-file),
[Environment variables](#environment-variables),
[Security and privacy](#security-and-privacy)

---

## Get started

### Install

You need [Node.js](https://nodejs.org) 24 or later and at least one of these AIs:

- Claude Code
- Codex
- Antigravity CLI, for Gemini
- Ollama or LM Studio, for models on your own computer. Codex must be installed too: it is the program that runs them.

```
npm install
npm run app
```

**No AI yet?** Click **Install** next to its name, at the first start or in **Settings**, **My AIs**. Deskterity runs the official installer of its maker, in a console that you can see, then offers to sign you in. You see the exact command first, and nothing starts before you click. No agent can do this, and it is not possible from a phone.

On first launch, Deskterity finds your AIs, asks a few questions and writes the configuration for you.

### Window and shortcut

| Command                      | What it does                                                       |
| ---------------------------- | ------------------------------------------------------------------ |
| `npm run app`                | Opens Deskterity in its own window, using Edge, Chrome or Chromium |
| `npm run dev`                | Builds the page and opens it in your usual browser                 |
| `npm start`                  | The same, without building the page again                          |
| `npm run shortcut` (Windows) | Adds a Deskterity icon to the desktop                              |

Closing the window stops Deskterity about ten seconds later. If agents are still working, they finish first, and you can reopen the window to watch them. An agent that is waiting for your answer does not keep Deskterity running.

The desktop icon starts Deskterity without a console. Its messages go to `.deskterity/deskterity.log`. If you move the folder, create the icon again.

### Windows installer

`Deskterity-Setup-….exe` installs everything, including Node.js, for the current user and without administrator rights. It does not include any AI. To update, run the newer installer. Your projects, conversations and settings are kept, even if you uninstall Deskterity.

To build it, install [Inno Setup 6](https://jrsoftware.org/isinfo.php) and run `npm run installer`. The result is in `release`. It is not signed, so Windows may show a warning. Anthropic's library for Claude Code is not included in the installer: if Claude Code is on the computer, Deskterity downloads that library from npm and checks that it is exactly the expected file.

### Your accounts

Deskterity starts the programs that you installed and signed in to yourself. It has no login of its own, and never reads or stores the credentials of those programs.

These programs also keep their own copy of your conversations, and their apps may list them. ChatGPT and Claude Code then show the title used in Deskterity. Deleting a conversation in Deskterity does not delete it there.

> [!IMPORTANT]
> **Read this before you use a subscription.** Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) do not let other products offer a claude.ai login, or route requests through a subscription on behalf of their users. They do not clearly settle the case of a local app like this one. For developers, the method they recommend is an API key.
>
> One person reported losing access to Antigravity after using it through another tool. Deskterity starts Google's official program rather than replacing it, but nobody can promise that this makes a difference. Use Gemini here at your own risk.

### Several accounts for one AI

Open **Settings**, **My AIs**, then **Add an account**. The official Claude Code or Codex program handles the sign-in, in a console that Deskterity shows you. Deskterity never sees your password.

- Your existing account stays where it is. Each additional one gets its own folder in `.deskterity/ai-accounts`. That folder contains its sign-in, so do not share it.
- New conversations use the account you selected. You can switch accounts in any conversation, next to the model. The new account receives what was said so far.
- Quotas and costs are shown per account.
- Deskterity never switches accounts by itself, even when a quota is empty.
- Gemini is limited to one account, because the Antigravity CLI keeps a single sign-in per computer.

---

## Choose who works

### How an AI is chosen

With **Auto**, Deskterity works out what kind of work you are asking for from the words of your request. This happens on your computer, without calling an AI. You see the choice before you start, and you can change it.

- **Changing AI:** use the menu at the top at any time, even to go from Claude to GPT or Gemini. The new AI receives what was said, up to a limit. An AI that comes back finds its own memory again. If agents are working, the change applies to your next message.
- **Auto in an open conversation:** each new request goes to the AI that suits it best. A short reply such as "yes, go on" stays with the current one, and nobody leaves the team.
- **When a quota runs out:** the chat tells you when it comes back, and offers to continue now with another AI or to resume automatically at that time. For the second option, leave the computer on; the window can be closed. You can decide in advance with `whenEmpty: ask | wait | relay`. After three attempts in a row, Deskterity stops and asks you.
- **When an AI is missing:** a fallback is chosen when the conversation starts.

### Teams

Several brands can work together. For example, Claude leads, GPT writes the code and makes the images, Gemini reviews, your local AI does the small tasks, and Kling makes the videos.

A new request shows your AIs at their desks. Choose who builds the team:

- **Auto:** the team takes its seats while you type. The AI that suits the main work best leads and does that part itself. A simple request only needs one AI. An AI with less than 10% of its quota left gives up its seat to the next one.
- **An AI:** it looks at your request, at the strengths of your AIs and at their quotas, then gives a reason for each role. This takes less than a minute and uses a little quota.
- **You:** start from the team on screen, or from the one you saved.
- **A single AI:** click the desk of the one you want.

Click a desk to change the AI, its model or its effort level. Nothing starts until you say so.

**Roles.** Plans, code, design, writing, images, videos, voice and music, 3D objects, research, testing, review and small tasks. Add or remove any of them. A role can also go to a connected MCP tool instead of an AI: a light model from the lead's brand then operates the tool, and nobody else on the team can use it.

**How the team works**

- The lead receives your request and calls the others when it needs them. Each agent has its own desk, color and screen. All their questions appear in the same place.
- Everyone follows the permissions of the conversation.
- For each request, the lead makes at most ten calls, or two per teammate in a larger team.
- If the team has a reviewer, new or heavily changed files are always reviewed. If the lead forgets, Deskterity asks for it once.
- Teammates share the same folder. The lead is told not to let two of them edit the same file at once, but Deskterity does not lock files.
- Paid online models are never suggested. You can still add them to the team yourself.

**Team**, in an open conversation, changes who does what from the next message on. Those who stay keep their memory, and another AI can take the lead.

**Talking to one agent.** Choose who receives your message next to the text field, or click a desk, then **Talk to this agent**. The reply appears in the chat, and the lead hears about it with your next message. A teammate that is working has to finish first.

**Keep this team** saves it in `config.yaml`:

```yaml
team:
  lead: claude/opus@high # provider/model, with an optional effort level
  code: codex/default
  image: codex/default
  video: tool/kling # a connected tool
```

The role names are `plan`, `code`, `design`, `write`, `image`, `video`, `sound`, `3d`, `search`, `test`, `review` and `quick`.

### Permissions

| Mode                | What happens                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| Work freely         | The default. Agents work inside the project without asking                        |
| Edit without asking | Agents change the project's files, and ask for everything else                    |
| Ask before acting   | Agents ask before they change a file or run a command                             |
| Suggest a plan      | Agents read and make suggestions, and change nothing                              |
| Allow everything    | Agents never ask. This is the "bypass" mode of Claude Code, Codex and Antigravity |

**Allow everything** is never the default, and you have to confirm it. Neither an imported file nor an AI can turn it on. Even then, you see any change to Deskterity's own settings before it is made.

**Reading is free in every mode:** the project, web searches and public web pages. Private addresses, unusual ports and very long links still need your approval.

**Requests are written in plain words**, such as "I want to delete files". They say what else the command does, and whether it touches files outside the project. The exact command is one click away. When Deskterity does not recognize the command, it is shown right away.

**With "Work freely",** each AI stays within its own limits:

- Codex, Antigravity and local AIs run commands in a system sandbox that can only write inside the project. Claude Code checks each risky command by itself. When an AI is unsure, it avoids the command or asks you.
- When Claude Code wants to change something outside the project, Deskterity always asks you. It recognizes the usual commands, but not a program that hides what it does.
- Antigravity may add a new file elsewhere, but asks before it changes or deletes one.
- Deskterity answers for you when a command only looks at the project, or is ordinary work such as saving it in Git. It does so only when it knows every word of the command. Publishing the work, deleting more than one named file and installing new packages are never on that list.
- **The project's own programs are asked once per conversation**: starting the app, running the tests, installing what the project lists. Outside the sandbox, such a program can do anything you can do, and an agent may have just written it. After you allow the first one, the usual commands start without a question. A request that you schedule remembers your answer from one run to the next.

**Tired of answering?** Choose **Stop asking me** in any request. From then on, the whole team works freely without being interrupted, the project's programs included. Payments and changes to the settings still need your approval.

### AIs on your computer

Deskterity finds [Ollama](https://ollama.com/download) and LM Studio by itself: see **Settings**, **AI on your computer**. With Ollama, it recommends a model that suits your computer's memory and downloads it in one click. There is no account and no quota.

- **Codex must be installed.** It is the program that makes the model work. It runs with separate settings, in `.deskterity/local`, without your ChatGPT account.
- **Recommended models:** the settings list models from well-known makers that your computer can run, sorted by size. Whether one fits is estimated from its size, not measured.
- **Your own models:** anything you created in Ollama or LM Studio appears by itself. **Add another model** accepts any Ollama name, or a Hugging Face address such as `hf.co/someone/model-GGUF`.
- **Models that cannot use tools** can still chat. They are marked "only talks", never touch your files and are never chosen by Auto.
- **Very large models** (DeepSeek V4, Kimi K3, GLM 5…) do not fit on a personal computer. You can add them one by one. They run online at Ollama, with your Ollama account, and may cost money. They are listed separately, and Deskterity never picks one by itself.
- **Memory:** Ollama gives models little memory by default. Deskterity creates a copy named `deskterity-…` with more. It shares the model's files, and is removed after you remove the model.
- **Other servers:** any server that supports OpenAI's Responses API works with `DESKTERITY_LOCAL_URL`.
- **Permissions:** in "Work freely", a local AI stays in the project folder, and asks before anything else. See [Permissions](#permissions).
- **Limits:** a local AI cannot look at images yet. It can only have them made.

The model stays on your computer, but the commands and tools you allow may still use the internet.

### Tools

In **Tools**, connect an MCP server once, and every AI can use it. Paste its address, its command or its block of settings. If the service needs an account, a sign-in link appears. Context7, DeepWiki, Hugging Face, Playwright, Notion and Linear are ready to connect in one click.

- **Your keys stay with Deskterity.** It connects to the tools and lends them to the AIs, which never receive the keys. They are saved in plain text in `.deskterity/accounts.json`: do not share that file. `config.yaml` only contains their names, such as `${NOTES_KEY}`.
- **Tools from an imported file stay off** until you turn them on, because a tool can run a program.
- **You can ask an AI to connect a tool:** "Connect Notes to Deskterity". It prepares the change, you see the exact address or command, and you accept or refuse. If a key is needed, Deskterity asks you for it and does not show it to the AI.
- **Agents do not take over your mouse.** Codex's computer use module is turned off in Deskterity.

### Images, videos and sounds

Any agent can have them made, whatever its brand, with or without a team. Choose who makes them in the settings, or in your request ("make the video with Kling").

| Who makes them                                               | What                   | What you pay                                                                          |
| ------------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------- |
| GPT or Gemini (Antigravity)                                  | Images                 | Included in your subscription                                                         |
| Gemini app                                                   | Images, videos         | Included in your subscription. Deskterity writes the prompt and picks up the download |
| LTX-2.5 on your computer                                     | Videos with sound      | Nothing, and no internet needed. Requires a large NVIDIA graphics card                |
| Google key (Gemini API)                                      | Images, videos         | Each use, after you agree. Google AI Pro and Ultra include a monthly credit           |
| A connected service (Higgsfield, Kling, Runway, ElevenLabs…) | Images, videos, sounds | Your credits with that service                                                        |

The results appear on the agents' screens and stay in the chat. Copies are kept in `.deskterity/media` until no conversation shows them. Links given by a tool are only downloaded from public `https` addresses.

#### LTX-2.5 on your computer

Once installed, it is the first choice for videos, unless you choose something else.

- **Requirements:** Windows, an NVIDIA card with at least 16 GB of memory, driver 580 or later, and 66 GB of free space. It has only been tested with a 24 GB card and 64 GB of RAM. With less, it may be slow or fail, and Deskterity tells you before you install it.
- **Install:** go to **Settings**, **Images, videos and sounds**, **Videos**, then **LTX-2.5, free on your computer**. Choose a drive. Deskterity downloads [ComfyUI](https://github.com/comfyanonymous/ComfyUI) and LTX-2.5 (53 GB), verifies every file and runs a test. You can pause, close Deskterity or lose your connection: the download resumes where it stopped. You can remove everything from the same place.
- **Already have ComfyUI?** Deskterity looks for it in `Deskterity\video-locale` on each drive, and in `ComfyUI` in your user folder. Otherwise, choose **I already have ComfyUI** and select its folder. It is saved as `comfyui:` in `config.yaml`. An imported file cannot change it, because Deskterity starts the program it contains.
- **Use:** it starts with the first video, makes one at a time, and frees the graphics card afterwards. Close your games first. A video can last up to 15 seconds and can start from one picture.
- **License:** by installing it, you accept the [LTX-2.5 license](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x), which is separate from Deskterity's. It is free, except for companies that earn 10 million dollars a year or more.

---

## Work with your agents

### Projects

A project is a name and a folder. Type a request, and Deskterity creates the folder in `Documents/Deskterity`, or in `DESKTERITY_PROJECTS`. You can also use a folder you already have.

Renaming a project only changes the name on screen. Removing one never deletes its files. Drag a conversation to another project to move it, or use **Manage**: the AI keeps its memory and continues in the new folder, and the files already made stay where they are.

### Workshop

- **Workshop** shows each agent at its desk. The lead's screen lists what each teammate is doing. A progress bar appears under a desk when the agent keeps a list of steps.
- **Screens** shows only the screens, larger.
- **Filter:** show all the agents, those at work, those waiting for you, or those at rest.
- **Searches** appear as a map that links the words to the files where they were found.
- **Timeline** (expert mode) shows when each agent worked, using the real start and end of each action.
- **Tiredness:** an AI looks tired below 40% of its quota, and exhausted below 10%.

A character's pose always reflects what its agent is really doing.

### Chat

Your messages are on the right. Each answer shows the agent's face, name and role, then the work in order: what the agent said, what it did ("8 commands, 1 file read") and the pictures it looked at. Open a line to see the command, its result or the lines that changed.

- **While agents work,** their latest actions stay visible, along with what each one is doing now.
- **When an agent needs permission,** its request takes the place of the message box.
- **Yellow has one meaning everywhere:** the main button, or something that is waiting for you.
- **Writing during the work:** the lead is asked to reply briefly and carry on. Claude Code can move commands to the background, and Codex can take a message mid-turn. Gemini receives it on its next turn.

**Writing a message**

- **Enter** sends, and **Shift+Enter** starts a new line.
- Attach files with the paper clip, paste them, or drop them on the page. A very long pasted text becomes a file.
- Type **`@`** and a few letters to insert the name of a file from the project.
- Drafts are kept for each conversation until you send them.
- You can edit a message and send it again, here or in a copy of the conversation. You choose whether the files go back too.

**Style of the answers.** Every AI gets the same instruction: the result first, then short sections and lists. Choose clear, short, detailed or step by step, at the top of a conversation or in the settings (`answers: balanced | short | detailed | steps`). Small local models may follow it less closely.

**Your instructions**

- **For every AI and project:** write them in **Settings**, **Instructions** (`wishes` in `config.yaml`).
- **For one project:** write them in **Manage the project**. The first `AGENTS.md`, `CLAUDE.md` or `GEMINI.md` found at the top of the folder is also given to every AI. Turn this off with `notes: false`.
- Instructions are requests, not locks. Only permissions really stop an agent.

**Long conversations.** An AI can only keep so much in mind. When a conversation reaches the level you chose (70% by default, `summary: 30` to `90`), Deskterity asks the AI for a summary before your next message. All the messages stay visible. A summary uses a little quota and may lose details. With `summary: off`, each program decides by itself. **Manage** shows how full a conversation is, and can summarize it right away.

For Claude, the percentage is based on 400,000 tokens, the size that Claude Code uses with its largest models. To change it, set `CLAUDE_CODE_AUTO_COMPACT_WINDOW` before you start Deskterity. During a single very long request, only the program itself can make a summary.

### Live pages and apps

**Web pages.** When an agent makes a web page, it appears on that agent's screen and updates as the work goes on. Click the desk to enlarge it and try it out.

- Each project has its own secret local address. A page cannot reach Deskterity, another project, or hidden files such as `.env`.
- These pages have no internet access by default. If a page needs it, a button lets you allow it until you leave the page. The page could then send out what it reads in the project folder. **Open apart** shows it in a tab of its own, with the same protection.

**Apps with their own server** (Vite, Next, React, Vue, Flask, Node…) run on the screen of the agent that started them. You can use the app while the agent works on it.

- The agent asks before it starts an app, as for any command. With "Work freely", a project's usual commands (`npm run dev`, `python app.py`…) only need your approval once per conversation. A command that would open the project to other devices on your network is always asked.
- Changes appear by themselves if the app supports it, as most development servers do. Otherwise, Deskterity reloads the page after each change.
- **Stop** ends the app and everything it started. **Start again** brings it back, even after Deskterity was closed. If the app fails, one click asks the agent to repair it.
- Each conversation can run one app, with three at most at the same time. They stop when Deskterity stops.
- An app has its own secret local address, shown only in Deskterity and closed to other websites. Unlike simple pages, it has internet access: its program already runs on your computer with your rights, like any command you accept.

### 3D objects

A `.glb`, `.stl` or `.obj` file saved in the project appears on its maker's screen and in the chat. Drag to rotate it, scroll to zoom. `.obj` files are shown without their colors. `.glb` files compressed with Draco, Meshopt or KTX2 are not supported yet: open them in a 3D program.

### Voice

- **Dictate:** the microphone turns your voice into text, in the language of the interface. You check the text and send it yourself.
- **Listen:** every answer has a **Listen** button. The speaker next to the message box reads each new answer aloud, and tells you when an agent is waiting. Code and addresses are skipped.
- **Talk to the agents:** a hands-free conversation. Your sentence is sent after two seconds of silence, the answer is read aloud, then the microphone opens again. Name an agent to reach it ("ask Claude to…"), ask "where is Gemini?", or say "stop the conversation". Approvals always need a click, so a misheard word cannot approve anything. The microphone turns off after three minutes of silence.

**Voices.** Choose a French and an English voice in the settings.

- Your computer's voices are used by default.
- Online voices sound better, mostly in Microsoft Edge, but the browser sends the text to its own service. Deskterity asks you first.
- [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) by Kyutai is an optional download that sounds natural and works offline (0.7 GB for French, 0.2 GB for English). The program is under the MIT license, and the voices are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

**Privacy.** Deskterity never records or keeps your voice. Recent browsers can transcribe it on your computer, after downloading the language once. Otherwise, the browser sends it to its own online service, but only if you agree. If the microphone does not work in your browser, try Chrome or Edge.

### Going back

Before each request, Deskterity remembers the content of the project's files. Under an answer, "3 files changed" shows every change line by line, and can restore one file or all of them. You can undo that right after.

- You do not need Git. The copies are kept in `.deskterity`. Turn this off with `history: false`.
- Folders such as `node_modules` are skipped, and very large files or projects are not fully saved. Deskterity tells you what cannot be restored before you confirm.
- Only the project's files are restored. A sent message, a database or a file changed elsewhere is not.

### Versions

A version saves the whole project as it is now. It is a [Git](https://git-scm.com) commit, so any other Git tool can read it. Git must be installed.

Open **Versions** at the bottom of the list, or press **Alt+G**.

- **Save:** review the changes line by line, choose the files, describe the changes and save. **Write with the AI** asks a light model to suggest the description.
- **Sensitive files:** a file that may contain a key or a password is left out until you select it yourself, and is not shown to the AI that writes the description. **Never keep** adds a file to `.gitignore`.
- **Put back as before** removes the changes made to a file. They are set aside, and **Bring the changes back** restores them until you save another version.
- **Come back to this version** restores the files of an older version, as changes that you can save or not. You can also undo the last version, as long as it has not been sent.
- **Send** and **Get** exchange versions with GitHub, GitLab or any other address. Git handles the sign-in, and Deskterity never sees it. On GitHub, you can open a pull request from the same menu.
- **Conflicts:** if both sides changed the same lines, nothing is modified, and you can ask an AI to merge them. Deskterity never overwrites what is online.

Versions never change a project's files while an agent is working there. From a phone, you can look, save and send. Everything else is done on the computer.

### Separate copies

Two agents working in the same folder can change the same files. To avoid that, a conversation can work in its own copy of the project: a [Git worktree](https://git-scm.com/docs/git-worktree), on its own `deskterity/…` branch.

- **Where to work**, under a new request, lets you choose. By default, a copy is used when an agent is already working in the project. Change this in **Settings**, **During the work** (`copies: busy | always | never`).
- **A copy starts from the last saved version,** so the project needs at least one. Unsaved changes are not included, and the page tells you how many there are. `.env` files are copied, along with anything listed in `.worktreeinclude`. Installed packages are not: the agent installs them if it needs them.
- **Add to the project** saves the work and merges it into the project's current branch. If there is a conflict, or unsaved changes in the same files, the project stays as it is and the page explains why. **Ask the agent** lets the agent merge both in its copy. A file that looks like it contains a password is never added automatically.
- **Go back to the project**, in **Manage**, removes the copy. Work that was not added stays in its branch. **Throw the copy away** deletes that work for good, after asking you.
- When you delete a conversation, its copy is removed ten minutes later. Its work stays in the branch.

Copies are kept in `~/.deskterity/copies`, or in `.deskterity-copies` next to the project if it is on another drive.

### Terminal

Open **Terminal** at the bottom of the list, or press **Alt+T**, for a real terminal in the project's folder. On Windows, choose between PowerShell, CMD, Git Bash and WSL in expert mode. Elsewhere, it is your usual shell.

- You can keep several open side by side, and each project finds its own again. A green dot means that a program is running.
- **Show to the AI** attaches the selected text, or the last lines, to your message. Until then, no AI can see a terminal, and none can type in one.
- Pasting several lines asks for confirmation, because each line runs at once.
- A terminal stays open when the page reloads. It stops with Deskterity, along with everything running in it.

### Finding your way

- **Ctrl+K** (Cmd+K on a Mac) searches actions, projects and every word of every conversation. The settings list all the shortcuts.
- **Manage** lets you pin, archive or duplicate a conversation, or export it as a Markdown file. A deletion can be undone for a short time.
- **Import conversations**, in the settings, brings in what you did with Claude Code and Codex in other apps, such as T3 Code. You choose which ones. The original files are only read: the AI continues in a copy, so the first app keeps its conversation unchanged. Your first message makes the AI read everything again, and **Only read the end again** uses less quota.
- **Open** a changed file in VS Code, Cursor, Windsurf or Zed, or show it in its folder. Deskterity never opens a file with its default program, because a script written by an AI would run.

### Schedule

Write a request as usual, then choose **Schedule** next to the start button. It can run once, every day, on certain days or every few hours. The result appears in the list like any other conversation.

- The computer must be on and Deskterity must be running, with or without its window. It stays in the background while a request is scheduled.
- **Start Deskterity with Windows** starts it without a window. It stops after two minutes if nothing is scheduled.
- If a run is missed by less than a day, it runs once when Deskterity starts. If it is missed by more, you are only told about it.
- A request does not start again while its previous run is unfinished. If you have read the previous result, it is archived at the next run.
- With Auto, the AI is chosen again for each run.

### While agents work

- **Notifications** tell you when an agent has finished or needs an answer, if the window is not in front. They are off until you allow them.
- **Sounds:** a few notes for the same events. Off by default.
- **Resume** (`resume: true`, on by default) continues work that was interrupted when Deskterity or the computer stopped. The AI first checks what is already done. After a day, or three times in a row, Deskterity waits for your click instead.
- **Awake** (`awake: true`) prevents the computer from sleeping while an agent works, on Windows and macOS. Closing a laptop still puts it to sleep.

### From your phone

Open **Settings**, then **Phone**. Turn on access and scan the code with your phone's camera: Deskterity opens in its browser.

- **At home:** the phone must be on the same Wi-Fi as the computer. There is nothing to install.
- **Anywhere:** this uses [Tailscale](https://tailscale.com), which is free for personal use. The computer's part is already in Deskterity: click **Sign in**. On the phone, install the Tailscale app and sign in with the same account. The first connection can take two minutes. Tailscale may ask you to sign in again after about six months. If you run Deskterity from its source code, build this part first with [Go](https://go.dev/dl) and `npm run anywhere`.

Only one of the two can be on at a time. If you switch, scan the new code.

| From the phone                                                                                                        | Only on the computer                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Read conversations, start or schedule a request, answer agents and their permission requests, stop them, undo changes | Settings, accounts, tools, instructions, terminals, opening a folder, "Allow everything", live pages, the dictation button and notifications |

The computer must be on and awake. **Remove** disconnects a phone immediately. If the computer's address changes, scan a new code.

### Usage

**Your quotas** has a card for each AI, or for each account if you have several:

- **What is left** of the five-hour and weekly quotas, and an estimate of what they are worth. The estimate divides the public price of the work done by the share of the quota it used. Below 3%, nothing is shown, because it would only be a guess.
- **The last 30 days:** what the work would have cost with the API, what your subscription costs, and the difference. Choose your plan, or type what you pay (`plans:`, in US dollars a month).
- Claude Code and Codex count all their work on this computer, in every app. For Gemini, only the work done in Deskterity is known. Work done on a website or another computer is never counted, so a quota may be worth more than shown.

**In Deskterity** shows a conversation, a project or everything, for each AI and model:

- **With the API:** the price of all the work at public prices. If a model has no known price, it is named instead of guessed.
- **To pay:** an estimate of what your API keys will be charged. The rest is covered by your subscriptions.
- **Tokens:** read, read again from the cache, and written.
- **Quota used:** the share of the five-hour quota that a conversation used. Work done elsewhere at the same time may add to it.

Tokens, quotas and account types come from the programs themselves. Prices are estimates, not invoices.

### Look and layout

- **Layout** shows a small plan of the window. Drag the projects, the messages or the agents to any side, or choose one of six ready-made layouts.
- **Drag the lines** between the zones to resize them. Double-click a line to restore its default size.
- **Characters:** office team or Christmas elves.
- **Themes:** graphite, paper, forest or Christmas. The theme can follow your computer's.
- **Comfort:** four text sizes, and **Keep everything still** to stop all movement. Your system's reduced-motion setting is respected.

---

## Reference

### Configuration file

Everything can be set in the settings, or in `config.yaml`, in the `.deskterity` folder of your home folder. You can export it and import it on another computer.

```yaml
version: 1
choice: auto # auto: an AI for each kind of work. default: always the same one
approvals: auto # auto, edits, ask, plan or all
effort: auto # auto, low, medium, high, xhigh, max or ultra: each model uses its closest level
models: # provider/model. Only "default" is required
  default: claude/sonnet
  review: codex/default
  quick: gemini/default
fallbacks: [claude, codex, gemini] # used when an AI is missing or out of quota
tools: # MCP servers
  notes:
    url: https://mcp.example.com/mcp
```

The file that Deskterity writes explains every option in its comments.

### Environment variables

| Variable                | Purpose                                                  |
| ----------------------- | -------------------------------------------------------- |
| `DESKTERITY_CLAUDE`     | Path to Claude Code, if it is not found                  |
| `DESKTERITY_CODEX`      | Path to Codex, if it is not found                        |
| `DESKTERITY_GEMINI`     | Path to Antigravity (`agy`), if it is not found          |
| `DESKTERITY_PORT`       | Local port, `4317` by default                            |
| `DESKTERITY_HOME`       | Where conversations and settings are saved               |
| `DESKTERITY_PROJECTS`   | Where new projects are created                           |
| `DESKTERITY_OLLAMA`     | Address of Ollama, `http://127.0.0.1:11434` by default   |
| `DESKTERITY_LMSTUDIO`   | Address of LM Studio, `http://127.0.0.1:1234` by default |
| `DESKTERITY_LOCAL_URL`  | Address of another local server                          |
| `DESKTERITY_MAX_BUDGET` | Estimated dollars after which a Claude agent must stop   |

### Security and privacy

To report a vulnerability, see [SECURITY.md](../SECURITY.md).

**Your data**

- Conversations and settings are saved on your computer, in `.deskterity` in your home folder.
- Deskterity itself only contacts the tools you connect and the links to the media they return. Each AI program talks to its own service, as usual.
- It also reads the public price list of [models.dev](https://models.dev), once a week at most, or once a day when a new model has no price. It sends nothing about you or your work.
- To estimate costs, Deskterity reads token counts in the files of Claude Code and Codex. It keeps none of their text, and never changes those files.
- Tool keys, and the address of the page while Deskterity runs, are stored in plain text in `.deskterity`. Another program running under your account could read them, as with most developer tools.
- A damaged file is never overwritten. It is kept under another name, and Deskterity tells you.

**The computer**

- The server only listens on `127.0.0.1`, and only accepts the page that was opened with the key of the current launch.
- By default, agents work freely inside the project folder, and not outside it. "Always allow" lasts for one conversation. See [Permissions](#permissions).
- Claude Code settings found in a project folder are not loaded, so a folder cannot give itself permissions. Its `AGENTS.md` or `CLAUDE.md` is passed on as advice, never as a permission.
- A terminal can do everything you can. It only opens on the computer, in the folder of a project on the list.
- A web page shown without internet access cannot use the ordinary ways to send data. This is not a wall against a page written to get around it: browsers offer no way to block video call connections (WebRTC). Do not open the pages of someone you do not trust in a folder that holds secrets.
- Text written by an agent or a tool can never make Deskterity contact another computer of your network, not even to check that a file exists.
- Looking at a project's versions never starts a program chosen by that project. Saving and sending run its Git hooks, as Git does everywhere. A `git.exe` file inside a project is never started.

**Phone access**

- It is off until you turn it on, and uses a separate port (5317).
- A code works once, for ten minutes. Each phone then has its own secret, and Deskterity only keeps a fingerprint of it.
- A phone can only send the messages listed in `server/rights.ts`. It cannot extend its own permissions, read keys or settings, or see a terminal. When an AI asks to change the settings or needs a key, only the computer can accept.
- **At home,** devices on the same network can reach that port, and the connection between the phone and the computer is not encrypted. Only use it on a Wi-Fi network you trust.
- **Anywhere,** nothing listens on your local network and nothing is public on the internet. A small program, written in Go, joins your private Tailscale network, which is encrypted end to end. It only leads to the phone access.
  - It rejects every device that you did not sign in yourself: other people on a shared account, devices shared with you, and servers.
  - It is built without the parts of Tailscale that can expose a computer publicly, listen on the local network, send logs, change files or obey a remote administrator.
  - Its identity is in `.deskterity/anywhere`. **Disconnect** invalidates it, then deletes it.
  - Someone who took over your Tailscale account would still need a code shown on your computer. Protect that account with two-step verification.
  - Tailscale's security fixes arrive with Deskterity's updates.
