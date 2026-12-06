// Met à jour le jeton du bot partout en une seule commande :  npm run jeton
//   1. te demande de coller le jeton (rien ne s'affiche) ;
//   2. vérifie auprès de Discord qu'il est valide — s'il est refusé, RIEN n'est modifié ;
//   3. l'écrit dans le fichier .env ;
//   4. l'envoie au secret Cloudflare DISCORD_TOKEN (wrangler secret put) ;
//   5. enregistre les commandes slash (npm run register).
// Le jeton n'est jamais affiché ni écrit ailleurs que dans .env et dans le secret Cloudflare.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ENV_FILE = process.env.NOVA_ENV_FILE ?? path.join(ROOT, ".env");
const API = process.env.NOVA_DISCORD_API ?? "https://discord.com/api/v10";
const onlyLocal = process.argv.includes("--local-seulement"); // .env seulement (tests)
const fromClipboard = process.argv.includes("--presse-papiers"); // lit le jeton copié, sans rien coller
const isWindows = process.platform === "win32";

const fail = (message) => {
  console.error(`\n❌ ${message}`);
  process.exit(1);
};

// Lit le presse-papiers (le jeton copié avec le bouton « Copy » du portail Discord).
function readClipboard() {
  if (process.env.NOVA_CLIPBOARD_TEXT !== undefined) return process.env.NOVA_CLIPBOARD_TEXT; // tests
  const commands = isWindows
    ? [["powershell", ["-NoProfile", "-Command", "Get-Clipboard"]]]
    : process.platform === "darwin"
      ? [["pbpaste", []]]
      : [["wl-paste", []], ["xclip", ["-selection", "clipboard", "-o"]], ["xsel", ["-b", "-o"]]];
  for (const [cmd, args] of commands) {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    if (r.status === 0 && r.stdout) return r.stdout;
  }
  return "";
}

// Lecture du jeton sans l'afficher. Terminal interactif : saisie masquée ; sinon (redirection) : tout stdin.
async function readToken() {
  if (fromClipboard) return readClipboard();
  if (!process.stdin.isTTY) {
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    return data;
  }
  process.stdout.write("Colle le nouveau jeton (il ne s'affiche pas) puis Entrée — ou, si le collage ne marche pas, appuie directement sur Entrée pour utiliser le jeton que tu viens de copier : ");
  return new Promise((resolve) => {
    let value = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          process.stdout.write("\nAnnulé.\n");
          process.exit(130);
        }
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value.trim() ? value : readClipboard()); // Entrée seule = jeton du presse-papiers
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

// Nettoyage : espaces, retours à la ligne, guillemets, et un éventuel préfixe « Bot » collé par erreur.
const token = (await readToken()).trim().replace(/^Bot\s+/i, "").replace(/\s+/g, "").replace(/^["']+|["']+$/g, "");

// 1. Forme du jeton : trois blocs séparés par des points.
if (!token) fail(fromClipboard ? "Le presse-papiers est vide. Retourne dans le portail Discord, clique sur « Copy » à côté du jeton, puis relance : npm run jeton -- --presse-papiers" : "Aucun jeton reçu. Copie-le d'abord dans le portail Discord (Bot > Reset Token > Copy), relance la commande, puis colle-le.");
if (!/^[\w-]{20,}\.[\w-]{5,}\.[\w-]{20,}$/.test(token)) {
  fail(`Ce n'est pas un jeton de bot (il fait ${token.length} caractères, avec trois blocs séparés par des points). Recopie-le avec le bouton « Copy » du portail Discord. Rien n'a été modifié.`);
}

// 2. Discord confirme que le jeton est valide.
let me;
try {
  const res = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bot ${token}`, "User-Agent": "DiscordBot (nova-club-bot, 1.0.0)" } });
  if (res.status === 401) {
    fail("Discord refuse ce jeton (ancien ou réinitialisé depuis). Dans le portail Discord : Bot > Reset Token > Copy, puis relance cette commande. Rien n'a été modifié.");
  }
  if (!res.ok) fail(`Discord a répondu ${res.status}. Réessaie dans un instant. Rien n'a été modifié.`);
  me = await res.json();
} catch (err) {
  fail(`Impossible de joindre Discord (${err.message}). Vérifie ta connexion internet. Rien n'a été modifié.`);
}
console.log(`✅ Jeton valide : bot « ${me.username} ».`);

// 3. Écriture dans .env (les autres lignes restent telles quelles).
const previous = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
const eol = previous.includes("\r\n") ? "\r\n" : "\n";
const lines = previous.split(/\r?\n/);
let replaced = false;
const updated = lines.map((line) => {
  if (/^\s*DISCORD_TOKEN\s*=/.test(line)) {
    replaced = true;
    return `DISCORD_TOKEN=${token}`;
  }
  return line;
});
if (!replaced) {
  if (updated.length && updated.at(-1) === "") updated.splice(updated.length - 1, 0, `DISCORD_TOKEN=${token}`);
  else updated.push(`DISCORD_TOKEN=${token}`);
}
fs.writeFileSync(ENV_FILE, updated.join(eol), "utf8"); // UTF-8 sans BOM
console.log(`✅ ${path.basename(ENV_FILE)} mis à jour.`);
if (onlyLocal) process.exit(0);

// 4. Secret Cloudflare : le jeton est transmis à wrangler par l'entrée standard (jamais sur la ligne de commande).
console.log("⏳ Envoi du jeton à Cloudflare…");
const secret = spawnSync("npx", ["wrangler", "secret", "put", "DISCORD_TOKEN"], {
  cwd: ROOT,
  input: `${token}\n`,
  stdio: ["pipe", "inherit", "inherit"],
  shell: isWindows,
});
if (secret.status !== 0) {
  fail("L'envoi à Cloudflare a échoué (voir le message ci-dessus). Le .env est à jour ; relance « npx wrangler login » si Cloudflare te le demande, puis « npm run jeton ».");
}
console.log("✅ Secret Cloudflare DISCORD_TOKEN mis à jour.");

// 5. Commandes slash.
console.log("⏳ Enregistrement des commandes…");
const register = spawnSync(process.execPath, ["--env-file=.env", path.join("scripts", "register-commands.js")], { cwd: ROOT, stdio: "inherit" });
if (register.status !== 0) fail("L'enregistrement des commandes a échoué (voir le message ci-dessus).");
console.log("\n🎉 Terminé : le bot et le .env utilisent le nouveau jeton, les commandes sont enregistrées.");
