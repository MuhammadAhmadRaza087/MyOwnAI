// Sets the owner password. Only a salted scrypt hash is written, never the password itself.
// The installer pipes the password in. By hand:  docker compose exec app node scripts/set-password.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

/** Asks in the terminal and shows a * for every character. */
function ask(question) {
  const { stdin, stdout } = process;
  stdout.write(question);
  stdin.setEncoding("utf8");
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((done) => {
    let typed = [];
    const read = (chunk) => {
      // Arrow keys and the marks some terminals put around pasted text are not part of a password.
      for (const c of chunk.replace(/\x1b\[[0-9;]*[A-Za-z~]/g, "")) {
        if (c === "\x03") {
          stdin.setRawMode(false);
          stdout.write("\nNothing was changed.\n");
          process.exit(130);
        } else if (c === "\r" || c === "\n") {
          // Copied text often starts with an empty line.
          if (!typed.length) continue;
          stdin.off("data", read);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          return done(typed.join(""));
        } else if (c === "\x7f" || c === "\b") {
          if (typed.pop()) stdout.write("\b \b");
        } else if (c === "\x15") {
          stdout.write("\b \b".repeat(typed.length));
          typed = [];
        } else if (c >= " ") {
          typed.push(c);
          stdout.write("*");
        }
      }
    };
    stdin.on("data", read);
  });
}

let password;
if (process.stdin.isTTY) {
  password = await ask("New password (10 characters or more): ");
  if ((await ask("Type it again: ")) !== password) {
    console.error("Those two were not the same. Nothing was changed. Run this again.");
    process.exit(1);
  }
} else {
  const lines = readline.createInterface({ input: process.stdin });
  password = await new Promise((done) => {
    lines.once("line", done);
    lines.once("close", () => done(""));
  });
  lines.close();
}
// Keep this rule the same as in lib/auth.ts.
const rest = password.toLowerCase().replace(/passwor[dt]|p[a@]ssw[o0]rd|qwerty(uiop)?|asdfgh(jkl)?|12345\d*|admin|welcome|letmein|iloveyou|myown(llm|ai)|pakistan/g, "");
if (password.length < 10 || password.length > 200 || rest.length < 6 || new Set(rest).size < 5) {
  console.error("Use 10 to 200 characters, and nothing easy to guess. Three or four random words work well. Nothing was changed.");
  process.exit(1);
}

const dir = path.resolve(process.env.DATA_DIR || "data");
const file = path.join(dir, "config.json");
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
// Keep these numbers the same as in lib/auth.ts.
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password.normalize("NFKC"), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
config.owner = { hash: `${salt.toString("hex")}:${hash.toString("hex")}`, version: (config.owner?.version ?? 0) + 1 };
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(`${file}.tmp`, JSON.stringify(config, null, 2), { mode: 0o600 });
fs.renameSync(`${file}.tmp`, file);
console.log("Password saved.");
if (process.stdin.isTTY) {
  console.log("Now restart the app:  docker compose restart app");
  // The terminal can stay open for reading and would keep this running.
  process.exit(0);
}
