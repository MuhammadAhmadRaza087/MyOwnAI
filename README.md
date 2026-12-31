<img src="public/logo.svg" alt="" width="72">

# MyOwnAI

**Your machine. Your data. Your AI.**

[![Check](https://github.com/MuhammadAhmadRaza087/MyOwnAI/actions/workflows/check.yml/badge.svg?branch=latest)](https://github.com/MuhammadAhmadRaza087/MyOwnAI/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Contributions welcome](https://img.shields.io/badge/contributions-welcome-brightgreen)](CONTRIBUTING.md)

A free, self-hosted AI chat that runs on your own computer or server. By [Ghost Dev Explains](https://ghostdevexplains.com).

**[▶ Watch the video tutorial](https://youtu.be/ylcENJYaEjc)**

[Install](#install-on-your-computer) · [Free cloud server](#install-on-a-free-oracle-cloud-machine) · [Models](#models) · [Video guides](#video-guides) · [Contribute](#contributing)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="The Models page. Each model shows its download size, the RAM it needs and whether it fits this machine.">
</picture>

- Streaming answers, chat history, search and dark mode, on desktop and phone
- Ask about a PDF, text or code file, and see how long reading it will take before you send it
- Knowledge bases: add documents once, then ask about them in any chat. Each answer shows the passages it came from
- Personas: ready-made instructions you pick by typing `/`, and you can write your own
- Short, normal or detailed answers
- Pin chats and sort them into folders
- Have answers read aloud, or type by voice (off by default)
- Edit a message and ask again, or download a chat as Markdown
- Share one chat with a read-only link, and switch the link off whenever you want
- A usage page with tokens, speed and what a cloud API would have charged
- Automatic daily backups, and one whenever you press a button
- Installs as an app on phones and desktops
- Nine ready-to-use models, plus single-file GGUF chat models from Hugging Face, checked before the download
- Every model shows the RAM it needs and whether it fits your machine
- Built-in database with no setup, or your own PostgreSQL or Oracle database, switched from the Settings page
- Made for a normal computer or a free Oracle Cloud machine (2 CPU, 12 GB RAM). No GPU needed

**Be realistic:** these are small models on a CPU. They can handle questions, summaries, writing and short code. They are not as good as ChatGPT, they make mistakes, and long answers take time.

## Install on your computer

You need [Docker](https://www.docker.com/products/docker-desktop/), about 10 GB of free disk, and enough RAM: 8 GB on Linux, 16 GB on Windows and macOS.

> [!WARNING]
> **On Windows and macOS, Docker normally gets only half of your RAM.** On an 8 GB computer that leaves about 4 GB, which is too little for the default model (Qwen 3.5 4B). See [Only 8 GB of RAM](#only-8-gb-of-ram) before you install.

Get the code first, with [git](https://git-scm.com):

```sh
git clone https://github.com/MuhammadAhmadRaza087/MyOwnAI.git myownai
cd myownai
```

**Linux or macOS**

```sh
bash install.sh
```

Choose "My own computer".

**Windows** (PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

Pick a password, then open http://localhost:3000. The first model (2.6 GB) downloads in the background.

### Only 8 GB of RAM

The app shows the RAM that Docker has, not what your computer has. On Windows or macOS with 8 GB, do one of these:

- **Use the smaller model.** Open **Models** and download **Qwen 3.5 2B**. It is a tight fit in 4 GB, so close other heavy programs.
- **Give Docker more RAM.** On macOS: Docker Desktop, **Settings > Resources**. On Windows: create the file `.wslconfig` in your user folder (`C:\Users\yourname`) with the lines below, run `wsl --shutdown`, then start Docker Desktop again. Windows itself then has only 2 GB left and can become slow.

```ini
[wsl2]
memory=6GB
```

## Install on a free Oracle Cloud machine

1. **Create the machine.** In the Oracle console go to Compute > Instances > Create. Pick Ubuntu, shape `VM.Standard.A1.Flex`, 2 OCPU and 12 GB memory. Save the SSH key. Give the boot volume 100 GB if you want several models.
2. **Open the ports.** Go to Networking > Virtual cloud networks > your network > Security Lists > Default. Add two ingress rules: source `0.0.0.0/0`, protocol TCP, destination ports `80` and `443`. The installer cannot do this step for you.
3. **Get a free address (optional).** Sign in at [duckdns.org](https://www.duckdns.org), create a name, and keep the page open for the token. You can skip this and [use the IP address](#use-the-ip-address-instead-of-a-name).
4. **Install.** Connect with SSH and run the commands below. Choose "A cloud server" and a password. Then choose the address: a free DuckDNS name (it asks for the name and the token), your own domain, or the IP address of the server.
   ```sh
   git clone https://github.com/MuhammadAhmadRaza087/MyOwnAI.git myownai
   cd myownai
   bash install.sh
   ```
5. **Open it** at `https://yourname.duckdns.org`, or at `https://` and your IP address.

Oracle can take back free machines that look idle, and its free limits can change. Use **Settings > Backup** regularly.

### Use the IP address instead of a name

You do not need DuckDNS or a domain. When the installer asks which address should open the app, choose **The server's IP address**. It finds the public IP address of the server, and the app opens at, for example, `https://203.0.113.10`. The connection is encrypted with a real certificate from Let's Encrypt, so the browser shows no warning.

- **Keep port 80 open.** The certificate lasts only 6 days. Caddy renews it by itself through that port.
- **Only public IPv4 addresses work**, not home network ones such as `192.168.1.5`.
- **If the address changes**, the old link stops working. Run `bash install.sh` again and it offers the new address. A name stays the same, so it is easier to keep.

To switch an existing install, change the `DOMAIN=` line in `.env` to the IP address (or back to a name) and run `bash install.sh`. Every device then has to sign in again.

## Install it as an app

This needs the `https://` address, or `localhost` on the same computer. The machine that runs the model must be on.

- **Android (Chrome):** menu > Add to Home screen > Install
- **iPhone (Safari):** Share > Add to Home Screen
- **Desktop (Chrome or Edge):** the install icon in the address bar

## Good to know about some features

- **Files:** PDF, text and code, up to 20 MB each. Scanned PDFs and pictures have no text to read, so they do not work. A file can use up to half of the context size; a longer one can be cut to its first part. Only the text is saved, together with the chat.
- **Knowledge:** make a knowledge base on the **Knowledge** page and choose it with the book button. For each question the app finds a few matching passages and gives only those to the model. That is good for "what does the handbook say about X", but not for "summarize the whole book"; attach a file for that. Search by meaning, also between languages, needs one extra download (0.3 GB). The model can still misread a passage, so check the sources under the answer.
- **Where documents are kept:** always in `knowledge.db` in the app's data volume, also when your chats are in PostgreSQL or Oracle. They are not part of the backups, so keep the original files.
- **Voice typing:** switch it on in **Settings > Voice**. Your browser does the work, and most browsers, Chrome included, send the sound to their own company for it. It needs an `https://` address or `localhost`.
- **Listen:** uses only voices installed on your device. If there is none for a language, such as Urdu, add one in the device's settings.
- **Shared links:** open a chat's options and choose **Share**. Anyone with the link can read that chat without a password, so check it for private things first. Thinking, attached files and passages from your documents are left out, but an answer can repeat what was in them. Messages written later are not added until you choose that. A link icon in the sidebar marks shared chats. **Stop sharing** and deleting the chat both end the link. The link only works for others if they can reach your app, so it needs an install on a server.
- **Usage page:** the cloud price is yours to set. It starts with the list price of GPT-5.4 mini from December 2026, so check the [current prices](https://developers.openai.com/api/docs/pricing). Deleted chats are not counted.
- **If your own database stops answering:** with PostgreSQL or Oracle, the app goes on without it. A bar at the top says so, new chats are kept in `waiting.db` in the app's data volume, and everything else keeps working. The app tries the database again every minute and moves those chats over when it is back. Your older chats are only in that database, so until then they cannot be opened, changed or backed up.
- **Backups:** the app makes one a day and keeps the last 7 days. **Settings > Backup > Back up now** makes one at any time. Those stay until you delete them, up to 20. All of them are in the app's data volume. They undo a mistake, but they are lost together with the machine. Download a copy now and then.
- **RAM:** after 15 minutes without a question the model leaves the RAM. It starts loading again as soon as you type your password or a message, or choose another model, so there is less to wait for. Change the time, or switch it off, in **Settings > Answers**.
- **Keyboard shortcuts:** press `Ctrl` + `/` (or `⌘` + `/`) for the list.

## Why "Reading the conversation" can take time

Before it answers, the model reads the whole chat. A CPU reads roughly 50 tokens per second, so a long chat can take a minute or more. The app remembers chats it has read, so this happens again only when the chat is new to that model, the memory is full, or the start of a very long chat was dropped. For shorter waits, start a new chat for a new topic, or lower **Settings > Answers > Context size**.

## Models

| Model | Good for | Recommended RAM (minimum) | Download | License |
|---|---|---|---|---|
| **Qwen 3.5 4B** (default) | Everyday use | 8 GB (6) | 2.6 GB | Apache 2.0 |
| Qwen 3.5 2B | Small machines | 8 GB (4) | 1.2 GB | Apache 2.0 |
| LFM2.5 8B-A1B | Fast generation, always thinks first | 12 GB (8) | 4.8 GB | LFM Open License |
| Gemma 4 E4B | Writing, many languages | 12 GB (8) | 4.6 GB | Apache 2.0 |
| Qwen 2.5 Coder 3B | Code | 8 GB (6) | 2.0 GB | **Non-commercial** |
| Foundation-Sec 1.1 8B | Security: defence | 16 GB (10) | 4.6 GB | See its NOTICE |
| DeepHat V1 7B | Security: testing your own systems | 16 GB (10) | 4.4 GB | Apache 2.0 + usage limits |
| DeepSeek R1 0528 (Qwen3 8B) | Maths and logic, very slow | 16 GB (10) | 4.7 GB | MIT |
| Qwen 3.5 4B Uncensored | Fewer refusals | 8 GB (6) | 2.5 GB | Apache 2.0 |

RAM figures are estimates for the whole machine. Press **Test speed** on the Models page to measure your own.

The Knowledge page can also download [EmbeddingGemma 300M](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) (0.3 GB, [Gemma Terms of Use](https://ai.google.dev/gemma/terms)). It only searches your documents.

Models come from Hugging Face and are not part of this project. Each has its own license. Use the security models only on systems you own or have permission to test. You are responsible for what you do with any model.

### Add a model to the list

Edit [`models.json`](models.json) and open a pull request. The size, checksum (`sha256`) and `revision` (the commit) come from Hugging Face.

To give installed copies new models without an update, host that file and set `MODELS_CATALOG_URL` in `.env`.

## Use your own PostgreSQL

Go to **Settings > Database**, choose PostgreSQL, and fill in the details or paste a connection URL.

- **Test connection** connects and creates the tables.
- **Use this database** switches over, and can copy your chats first.

If anything fails, the app stays on the database it was using. The old data is not deleted. With a hosted database, your chats are stored with that provider.

For a server on the same computer, `localhost` works. PostgreSQL must accept connections from Docker: on Linux, set `listen_addresses` in `postgresql.conf` and allow `172.16.0.0/12` in `pg_hba.conf`.

## Use a free Oracle Autonomous Database

The Oracle console may call it "Autonomous AI Database".

Optional. The built-in database is simpler. This keeps your chats safe if the machine is lost.

1. In the Oracle console, create an **Autonomous Database** with **Always Free** switched on. Choose Transaction Processing and set the ADMIN password.
2. On its page, under **Network**, set access to **Allowed IPs** and add the public IP address of the machine that runs MyOwnAI.
3. Turn off **Require mutual TLS (mTLS) authentication**.
4. Open **Database connection**, set TLS authentication to **TLS**, and copy the connection string that ends in `_low`.
5. In MyOwnAI go to **Settings > Database > Oracle**, paste it, enter `ADMIN` and the password, and press **Test connection**.

If you cannot turn mTLS off, download the wallet zip instead, copy the **mTLS** string, and add `ewallet.pem` from the zip together with the wallet password.

The app sends a small query twice a day so a free database is less likely to be stopped as idle.

## Everyday commands

Run these in the project folder. On Linux you may need `sudo`.

| Task | Command |
|---|---|
| Stop | `docker compose down` |
| Start | `docker compose up -d` |
| Logs | `docker compose logs -f` |
| Update | see [Update to the latest version](#update-to-the-latest-version) |
| Forgotten password | `docker compose exec app node scripts/set-password.mjs`, then `docker compose restart app` |

**Careful:** `docker compose down -v` also deletes your chats and models.

## Update to the latest version

In the project folder (on a server, connect with SSH first):

```sh
cd ~/myownai
git pull
bash install.sh
```

The installer rebuilds the app and restarts it. It keeps `.env`, your password, chats and models. The site is offline for a few seconds during the restart. `docker compose restart` alone is not enough, because it starts the old build again.

| What changed | Command after `git pull` |
|---|---|
| Code, `models.json` or anything you are unsure about | `bash install.sh` |
| Only `README.md` | nothing |
| Only `Caddyfile` or `Caddyfile.ip` | `sudo docker compose restart caddy` |

Old builds use disk space. Remove them now and then with `sudo docker image prune -f`.

### Install a specific version

The `latest` branch always holds the latest version. Every version also has its own branch, such as `release/1.1.0`. All of them are in the [list of branches](https://github.com/MuhammadAhmadRaza087/MyOwnAI/branches).

To install one, name its branch when you clone. Then go on with the usual install steps:

```sh
git clone -b release/1.1.0 https://github.com/MuhammadAhmadRaza087/MyOwnAI.git myownai
```

This copy stays on that version. The app still tells you about newer ones, but `git pull` does not install them. To move to the latest version:

```sh
git switch latest
git pull
bash install.sh
```

On Windows, run the installer the same way as when you first installed the app.

**Careful:** all copies on one machine use the same chats, models and password, even from different folders. Going back to an older version is not tested, so download a backup in the app first. New versions get the fixes, including security fixes. Older ones do not.

## How it works

Everything runs on your machine. Pink arrows are the path of a question and its answer. Dashed arrows are used only in some setups.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img src="docs/architecture-light.svg" alt="The browser reaches the app through Caddy. The app gets answers from the engine and keeps its data in volumes.">
</picture>

- **app** is the website and everything behind it: sign-in, chats, knowledge, downloads and backups.
- **engine** is llama.cpp. It only runs the models.
- **Caddy** adds HTTPS on a server. On your own computer it is not used.

### What happens when you ask something

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/request-dark.svg">
  <img src="docs/request-light.svg" alt="The model loads while you type. The question goes from the browser to the app, the database and the engine, and the answer comes back token by token.">
</picture>

Steps 8 to 10 take the longest, because the model runs on the CPU. The answer belongs to the app and not to the browser tab, so it is finished and saved even if you close the page. You can change the idle time of step 13 in **Settings > Answers**.

## Security

- Every install stands alone: its own password, its own random key, its own data. There is no default password and nothing is shared with other installs.
- There is one owner account. After 8 wrong passwords, that visitor is blocked for 15 minutes. Easy passwords are refused.
- **Settings > Password** lists every signed-in device. Sign out one, or all others at once. An open page on that device goes back to the sign-in page within a few seconds, and signing out also ends the session on the server.
- A shared chat is the only chat text that can be read without the password. Its link holds a random 128-bit code, and search engines are told not to list it.
- Your password is saved only as a salted scrypt hash. It is not in `.env` or any other file.
- The model starts loading while the password is being typed, so a visitor who has not signed in can trigger that too. They can only load your chosen model into free RAM, at most once a minute. They cannot replace a loaded model or read anything.
- `.env` can hold your DuckDNS token. Keep that file private.
- The model engine has no password, so its port is not published. Only the app talks to it. It also has no internet access, so a harmful model file has no way to send your chats anywhere.
- Pages run only the app's own scripts. Text from a model or a file cannot become code.
- The app answers only under `localhost`, IP addresses, your `DOMAIN` and simple network names. If you use your own proxy or Tailscale, add that name to `.env`, for example `ALLOWED_HOSTS=chat.example.com`, then run `docker compose up -d`.
- Never publish `.env`, the data volume or a backup file. Found a security problem? See [SECURITY.md](SECURITY.md).
- On your own computer, the app only answers to that computer. On a server, it is reached through HTTPS.
- A database password cannot be hashed, because the app has to send it to the database. It is stored encrypted and never sent back to the browser. The key is in the same data volume, so protect that too.
- To open old chats quickly, the engine keeps up to 4 GB of already read chats in the `cache` volume. Text from a deleted chat can stay there until it is replaced. To empty it now:

  ```sh
  docker compose stop engine
  docker compose run --rm --no-deps --entrypoint sh engine -c 'rm -f /cache/*.cache'
  docker compose up -d
  ```
- Backups in the data volume are plain, unencrypted JSON. A deleted chat stays in the daily ones for up to 7 days, and in those you made yourself until you delete them.
- The app contacts Hugging Face for models. It also asks GitHub twice a day for the newest version number. You can switch that off in **Settings > About**, where a button also asks right away.
- Images linked in answers are not loaded, so a model cannot leak your chat through one.

## Development

You need Node 22 or newer and [`llama-server`](https://github.com/ggml-org/llama.cpp/releases). Start the app first, because it writes `presets.ini`:

```sh
npm install
npm run dev        # prints a password on the first start
```

Then, in a second terminal:

```sh
llama-server --port 8080 --models-preset data/models/presets.ini --models-max 2 --parallel 1
```

Checks:

```sh
npm test
npm run typecheck
TEST_PG_URL=postgresql://user:pass@localhost:5432/empty_db npm test   # also tests PostgreSQL
```

| Path | What is in it |
|---|---|
| `app/` | Pages and API routes |
| `components/` | Interface |
| `lib/` | Server code: models, downloads, answers, database, sign-in |
| `models.json` | The model list |

For a release, raise `version` in `package.json`. Installed copies compare it with their own to show the update notice. It works once `repo` in `lib/brand.ts` names a public GitHub repository.

Built with [Next.js](https://nextjs.org) and [llama.cpp](https://github.com/ggml-org/llama.cpp).

## Contributing

Help is welcome, also without code: report your speed, a bug or a confusing step. For code, start with a [good first issue](https://github.com/MuhammadAhmadRaza087/MyOwnAI/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and read [CONTRIBUTING.md](CONTRIBUTING.md).

If MyOwnAI is useful to you, a star helps other people find it.

## Video guides

Start with the [MyOwnAI tutorial](https://youtu.be/ylcENJYaEjc). More tutorials are on [YouTube](https://www.youtube.com/@ghostdevexplains) and [ghostdevexplains.com](https://ghostdevexplains.com).

## License

[MIT](LICENSE) for this project's code. Models have their own licenses.
