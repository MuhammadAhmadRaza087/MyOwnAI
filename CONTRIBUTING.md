# Contributing to MyOwnAI

Thanks for looking. You do not need to know AI or llama.cpp to help. Most of the app is TypeScript and Next.js, and some of the most useful help needs no code at all.

## Help without writing code

- **Report your speed.** Press **Test speed** on the Models page and post your CPU, RAM, model and result.
- **Report a bug.** Say what you did, what you expected and what happened. Add your OS, RAM and the app version. Remove private things from logs first.
- **Fix the docs.** If a step in the README confused you, it will confuse others too.

Found a security problem? Do not open an issue. Follow [SECURITY.md](SECURITY.md).

## Your first code change

1. Pick an issue labelled `good first issue` and comment that you are taking it. For anything big, open an issue first so we can agree on the idea before you spend time on it.
2. Fork the repository, clone your fork and make a branch from `latest`.
3. Install and start the app. You need Node 22 or newer:

   ```sh
   npm install
   npm run dev        # prints a password on the first start
   ```

   To get real answers from a model, start `llama-server` as well, as described under [Development](README.md#development). The checks below do not need it.
4. Make the change, then run what the automatic check runs:

   ```sh
   npm run typecheck
   npm test
   npm run build
   ```

5. Open a pull request against `latest`. Say what changed and why. Add a screenshot if the interface changed.

## What makes a pull request easy to merge

- One change per pull request.
- A test in `tests/` when you change something in `lib/`.
- No new dependency unless the issue agreed on it.
- Nothing that sends chats or files to an outside service by default. Keeping data on the user's machine is the point of the project.
- AI tools are fine, but read, run and understand the code before you send it.

## Add a model

Edit [`models.json`](models.json). It must be a single-file GGUF chat model from Hugging Face. Copy an existing entry and fill in the size, `sha256`, `revision` and license from the model's page. In the pull request, say which machine you tried it on and how it did.

## License

Your contribution is released under the [MIT license](LICENSE), like the rest of the code.
