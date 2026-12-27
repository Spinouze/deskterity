# Contributing to Deskterity

Thank you for your interest. Bug reports, ideas and code are all welcome, and you do not need to be a developer to help: telling us what confused you is just as useful.

## Report a bug or suggest an idea

[Open an issue](https://github.com/Spinouze/deskterity/issues/new/choose) and follow the form. Before you attach a screenshot or a log, check that it does not show a key, a password or a private conversation.

For a security problem, do not open an issue. Follow [SECURITY.md](SECURITY.md) instead.

## Set up the project

You need [Node.js](https://nodejs.org) 24 or later and Git.

```
git clone https://github.com/Spinouze/deskterity.git
cd deskterity
npm install
npm run dev
```

You do not need an AI to run the tests: they use stand-ins, and never touch your accounts or quotas.

| Command             | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `npm run dev`       | Builds the page and opens it in your browser                    |
| `npm run check`     | Checks formatting and types, runs the tests and builds the page |
| `npm run format`    | Formats the code with Prettier                                  |
| `npm run typecheck` | Checks types only                                               |
| `npm test`          | Runs the tests only                                             |

## Find your way in the code

| Folder      | What it contains                                                      |
| ----------- | --------------------------------------------------------------------- |
| `shared`    | The messages between the page and the server, validated on arrival    |
| `server`    | Runs the AIs (`server/drivers`), follows their work, saves everything |
| `web`       | The page: workshop, screens, questions and chat                       |
| `anywhere`  | The private connection for phones, in Go                              |
| `installer` | The Windows installer                                                 |
| `live`      | The test version, described below                                     |
| `tests`     | The automated tests                                                   |

## Send a change

For anything larger than a small fix, open an issue first, so that nobody works for nothing.

1. Create a branch and make your change. Keep it to one subject.
2. Add a test if you change how something behaves.
3. Run `npm run check`.
4. Open a pull request that says what changes for the person using Deskterity, and how you checked it.

A few rules keep the project consistent:

- **Screens must be easy to understand.** Use plain words, the same word for the same thing everywhere, and no technical terms outside expert mode.
- **Every text exists in English and French,** in `web/i18n.ts`. If you do not speak one of them, say so in the pull request.
- **Yellow is reserved** for the main button and for what is waiting for the person.
- **What the characters show must be true.** A pose or a screen never pretends that an agent is working.
- **Comments explain why,** not what the code already says.
- **Never read, copy or store the credentials of the AI programs.** Only their official sign-in may be used.

## Test version

If you use Deskterity every day while working on it, the test version runs next to your installed one, with its own copy of the data in `~/.deskterity-test`.

- `npm run live:shortcut` creates the "Deskterity test" icon (Windows).
- `npm run live` gives it the current state of the code. An open window updates itself once no agent is working.

## Phone access from anywhere

This part needs [Go](https://go.dev/dl).

- `npm run anywhere` builds the program. Without it, "Anywhere" is not offered in the settings.
- `npm run anywhere:test` tests it on a network of its own.

## License

By contributing, you agree that your work is released under the [MIT license](LICENSE).
