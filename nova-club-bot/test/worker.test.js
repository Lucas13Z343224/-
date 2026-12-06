// Tests locaux : Discord et KV sont simulés, rien n'est envoyé à un vrai serveur.
// Lancer avec : npm test
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import cfg from "../config.json" with { type: "json" };

// Nom du fichier « -haut » utilisé par un panneau. Il peut changer si tu as lancé « npm run banniere --appliquer »
// (banniere-formation-haut-fond.gif) : les tests suivent donc config.json au lieu d'un nom écrit en dur.
const hautFile = (banner) => (banner === "banniere-formation" ? new URL(cfg.formation.banner_haut_url).pathname.split("/").pop() : `${banner}-haut.gif`);

const GUILD = "100000000000000001";
const USER = { id: "200000000000000002", username: "Élodie.Test", global_name: "Élodie" };
const STAFF = { id: "300000000000000003", username: "staffeur" };
const APP = "400000000000000004";

const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const publicKeyHex = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("hex");

let calls;
let kv;
let routes;
let assetCalls;
let assets; // { missing: Set, none: bool }
const GIF_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3, 4, 5, 6, 7, 8]);
// Les messages publiés en « fichier » partent en multipart/form-data : on relit payload_json et le fichier joint.
function parseBody(raw) {
  if (raw instanceof FormData) {
    const payload = JSON.parse(raw.get("payload_json"));
    Object.defineProperty(payload, "__file", { value: raw.get("files[0]"), enumerable: false });
    return payload;
  }
  return JSON.parse(raw);
}

function makeEnv() {
  return {
    DISCORD_APPLICATION_ID: APP,
    DISCORD_PUBLIC_KEY: publicKeyHex,
    DISCORD_TOKEN: "fake-token",
    MEMBER_ROLE_ID: "500000000000000005",
    STAFF_ROLE_ID: "600000000000000006",
    TICKET_CATEGORY_ID: "700000000000000007",
    LOG_CHANNEL_ID: "800000000000000008",
    UNFURL_WAIT_MS: "0", // pas d'attente dans les tests
    ASSETS: assets.none
      ? undefined
      : {
          fetch: async (req) => {
            const path = new URL(req.url).pathname;
            assetCalls.push(path);
            if (assets.missing.has(path)) return new Response("introuvable", { status: 404 });
            return new Response(GIF_BYTES, { headers: { "content-type": "image/gif" } });
          },
        },
    TICKETS: {
      get: async (k) => kv.get(k) ?? null,
      put: async (k, v) => void kv.set(k, v),
      delete: async (k) => void kv.delete(k),
    },
  };
}

beforeEach(() => {
  botSetup = { everyone: BASE_PERMS, botRole: 0n, overwrites: [] };
  calls = [];
  kv = new Map();
  routes = [];
  assetCalls = [];
  assets = { missing: new Set(), none: false };
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body };
    calls.push(call);
    for (const [method, re, reply] of [...routes, ...defaultRoutes()]) {
      if (method === call.method && re.test(call.url)) return reply(call);
    }
    return new Response(null, { status: 204 });
  };
});

const route = (method, re, reply) => routes.push([method, re, reply]);
// Permissions du bot dans un salon autre que celui de la commande (calcul : salon + membre + rôles). Par défaut : tout est permis.
const ATTACH = 1n << 15n;
const BASE_PERMS = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 15n) | (1n << 16n);
let botSetup = { everyone: BASE_PERMS, botRole: 0n, overwrites: [] };
// Salons du serveur : noms avec emoji et séparateur devant, comme sur un vrai serveur Nova Club.
const SALON = (n) => `11100000000000000${n}`;
const CHANNELS = [
  { id: "900000000000000001", type: 4, name: "TICKETS" }, // catégorie : ignorée
  { id: "900000000000000002", type: 2, name: "discussion" }, // vocal : ignoré
  { id: SALON(1), type: 0, name: "💬｜discussion" },
  { id: SALON(2), type: 0, name: "❓｜questions-aide" },
  { id: SALON(3), type: 0, name: "💰｜résultats-élèves" },
  { id: SALON(4), type: 0, name: "🎥｜témoignages" },
  { id: SALON(5), type: 0, name: "🔥｜ventes-auto" },
  { id: SALON(6), type: 0, name: "✉️｜ouvrir-un-ticket" },
  { id: SALON(7), type: 0, name: "❔｜faq" },
  { id: SALON(8), type: 0, name: "🛠️｜outils" },
  { id: SALON(9), type: 5, name: "📣｜annonces" },
  { id: "1111000000000000010", type: 0, name: "📜｜règlement" },
  { id: "1111000000000000011", type: 0, name: "📖｜commence-ici" },
];
const defaultRoutes = () => [
  ["GET", /\/guilds\/\d+\/channels$/, () => jsonRes(CHANNELS)],
  ["GET", /\/users\/@me$/, () => jsonRes({ id: "400000000000000004", avatar: "abc123" })],
  ["GET", /\/channels\/\d+$/, () => jsonRes({ id: "999000000000000000", permission_overwrites: botSetup.overwrites })],
  ["GET", /\/guilds\/\d+\/members\/\d+$/, () => jsonRes({ roles: ["777000000000000007"] })],
  ["GET", /\/guilds\/\d+\/roles$/, () => jsonRes([
    { id: GUILD, permissions: String(botSetup.everyone) },
    { id: "777000000000000007", permissions: String(botSetup.botRole) },
  ])],
];
const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status });

async function send(interaction, { badSignature = false } = {}) {
  const body = JSON.stringify({ application_id: APP, token: "tok", guild_id: GUILD, ...interaction });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const sig = await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(timestamp + body));
  let hex = Buffer.from(sig).toString("hex");
  if (badSignature) hex = (hex[0] === "a" ? "b" : "a") + hex.slice(1);
  const pending = [];
  const res = await worker.fetch(
    new Request("https://bot.example/", {
      method: "POST",
      headers: { "X-Signature-Ed25519": hex, "X-Signature-Timestamp": timestamp },
      body,
    }),
    makeEnv(),
    { waitUntil: (p) => pending.push(p) },
  );
  await Promise.all(pending);
  return { status: res.status, data: res.status === 200 ? await res.json() : null };
}

const admin = { user: STAFF, roles: [], permissions: String(1n << 3n) };
const member = { user: USER, roles: [], permissions: "0" };
const staffMember = { user: STAFF, roles: ["600000000000000006"], permissions: "0" };
const originalEdit = () => calls.find((c) => c.method === "PATCH" && c.url.includes("@original"));
const followUps = () => calls.filter((c) => c.method === "POST" && /\/webhooks\/\d+\/tok$/.test(c.url)).map((c) => JSON.parse(c.body));
const V2 = 1 << 15; // ancienne mise en page (composants V2)
const ORANGE = 0xff6b1a;
async function publish(name, extra = []) {
  calls = [];
  assetCalls = [];
  await send({ type: 2, member: admin, channel_id: "1", data: { name, options: [{ name: "salon", type: 7, value: "999000000000000000" }, ...extra] } });
  const sentPosts = calls.filter((c) => c.method === "POST" && c.url.endsWith("/channels/999000000000000000/messages"));
  const posts = sentPosts.map((c) => parseBody(c.body));
  return { body: posts[0], posts, edit: JSON.parse(originalEdit().body).content };
}
const withVideoMode = async (mode, fn) => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = config.formation.video_mode;
  config.formation.video_mode = mode;
  try {
    return await fn();
  } finally {
    config.formation.video_mode = old;
  }
};
const withQuestionsChannel = async (fn) => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  config.tickets.questions_channel_id = "123456789012345678";
  try {
    return await fn(config);
  } finally {
    config.tickets.questions_channel_id = "REMPLACE_PAR_ID_SALON_QUESTIONS";
  }
};
const buttons = (body) => (body.components ?? []).flatMap((r) => r.components);
const HOST = "https://nova-club-bot.novaclub.workers.dev/";
const PAD = (n) => "\u2800".repeat(n); // caractères invisibles « ⠀ » (U+2800)
const BAR = 0x2b2d31; // couleur du fond de Discord : barre latérale invisible
// Mise en page commune : un seul message, pas de composants V2, encadré principal à barre orange.
// "fichier" (défaut) : GIF « -haut » = pièce jointe (multipart), aucun lien dans le texte, un seul encadré (le texte).
// "haut_encadre" : 1er encadré = bannière seule (barre #2B2D31), 2e encadré = l'encadré habituel.
// "haut"    : adresse de la bannière = contenu du message, seule sur sa ligne.
// "encadre" : ancienne bannière dans l'encadré (embed.image).
// Renvoie l'encadré principal.
function assertLayout(body, banner, title, position = "fichier") {
  assert.equal(body.flags, undefined);
  let e;
  if (position === "fichier") {
    assert.equal(body.content, undefined);
    assert.deepEqual(body.attachments, [{ id: 0, filename: "banniere.gif" }]);
    assert.equal(body.__file.name, "banniere.gif");
    assert.equal(body.__file.type, "image/gif");
    assert.equal(assetCalls[0], `/${hautFile(banner)}`); // lu dans les fichiers statiques, pas par une URL externe
    assert.ok(!JSON.stringify(body).includes("workers.dev/banniere")); // aucun lien d'image dans le message
    e = body.embeds[0];
    assert.equal(e.image, undefined);
  } else if (position === "haut_encadre") {
    assert.equal(body.content, undefined);
    const [first, main] = body.embeds;
    assert.deepEqual(first, { color: BAR, image: { url: `${HOST}${hautFile(banner)}?v=4` } }); // l'image, rien d'autre
    e = main;
    assert.equal(e.image, undefined);
  } else if (position === "haut") {
    e = body.embeds[0];
    assert.equal(body.content, `${HOST}${hautFile(banner)}?v=4`);
    assert.ok(!body.content.includes("\n"));
    assert.equal(e.image, undefined);
  } else {
    e = body.embeds[0];
    assert.equal(body.content, undefined);
    assert.equal(e.image.url, `${HOST}${banner}.gif?v=4`);
  }
  assert.equal(e.title, title);
  assert.equal(e.color, ORANGE);
  if (title === "🤖 Nova Autopilot") assert.equal(e.footer, undefined); // pas de pied de page sur Nova Autopilot (ni /annonce)
  return e;
}
const withPosition = async (position, fn) => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = config.banner_position;
  config.banner_position = position;
  try {
    return await fn(config);
  } finally {
    config.banner_position = old;
  }
};

test("répond au PING de Discord", async () => {
  const r = await send({ type: 1 });
  assert.deepEqual(r.data, { type: 1 });
});

test("refuse une signature invalide (401)", async () => {
  const r = await send({ type: 1 }, { badSignature: true });
  assert.equal(r.status, 401);
});

test("/panel-tickets refusé pour un non-administrateur", async () => {
  const r = await send({ type: 2, member, data: { name: "panel-tickets" }, channel_id: "9" });
  assert.match(r.data.data.content, /administrateurs/);
  assert.equal(calls.length, 0);
});

test("/panel-reglement : texte du serveur, puces, salon du ticket cliquable, bouton sous le message", async () => {
  const { body, edit } = await publish("panel-reglement");
  const e = assertLayout(body, "banniere-reglement", "Règlement du serveur Discord Nova Club");
  assert.equal(e.description.match(/^• Il est interdit/gm).length, 5); // 5 règles à puces, pas numérotées
  assert.ok(!/\*\*1\.\*\*/.test(e.description));
  assert.match(e.description, /• Il est interdit de contacter les membres en message privé pour vendre des services, formations, bots, produits ou autres ;/);
  assert.match(e.description, /Tout partage entraîne un bannissement immédiat et définitif\./);
  assert.ok(e.description.includes(`⚠️ Si quelqu'un te contacte en MP pour l'une de ces raisons → signale-le dans <#${SALON(2)}>, rubrique 🚨 Signaler un problème.`));
  assert.equal(e.footer.text, "NOVA CLUB | E-commerce");
  assert.ok(!e.description.includes("{salon:"), "tous les salons sont remplacés");
  assert.equal(buttons(body)[0].custom_id, "rules:accept");
  assert.equal(buttons(body)[0].label, "J'ai lu et j'accepte");
  assert.match(edit, /publié/);
  assert.doesNotMatch(edit, /introuvable/);
});

test("/panel-infos : « Commence ici » avec salons cliquables et réseaux officiels", async () => {
  const { body } = await publish("panel-infos");
  const e = assertLayout(body, "banniere-informations", "Bienvenue sur le Discord Nova Club");
  assert.match(e.description, /^La communauté privée des élèves de la formation dropshipping eBay & Etsy 🚀/);
  assert.ok(e.description.includes("📌 **Commence ici**"));
  assert.ok(e.description.includes("📖 Merci de lire le règlement → <#1111000000000000010>")); // « règlement », et non « commence-ici »
  assert.ok(e.description.includes(`💬 Pour discuter avec la communauté → <#${SALON(1)}>`));
  assert.ok(e.description.includes(`❓ Pour poser tes questions sur la formation ou ta boutique → <#${SALON(2)}>`));
  assert.ok(e.description.includes(`💰 Pour partager tes résultats et ventes → <#${SALON(3)}>`));
  assert.ok(e.description.includes(`🎥 Pour voir les témoignages des élèves → <#${SALON(4)}>`));
  assert.ok(e.description.includes(`🔥 Pour voir les nouvelles ventes auto en direct → <#${SALON(5)}>`));
  assert.ok(e.description.includes(`✉️ Pour contacter notre équipe → <#${SALON(2)}>`));
  assert.ok(e.description.includes(`❔ Pour les questions fréquentes → <#${SALON(7)}>`));
  assert.ok(e.description.includes(`🛠️ La liste des outils qu'on utilise → <#${SALON(8)}>`));
  assert.ok(e.description.includes("🌐 Nos réseaux officiels"));
  assert.ok(e.description.includes("Site web : https://novaclub.eu"));
  assert.ok(!e.description.includes("à compléter")); // les réseaux sans adresse sont masqués
  assert.ok(!/YouTube|TikTok|Instagram/.test(e.description));
  assert.equal(e.footer.text, "NOVA CLUB | E-commerce");
  assert.ok(!e.description.includes("{salon:"), "tous les salons sont remplacés");
  assert.equal(body.components, undefined);
});

test("/panel-tickets : texte « Ouvrir un ticket », consigne vers le salon des questions, menu sans bouton", async () => {
  const { body } = await publish("panel-tickets");
  const e = assertLayout(body, "banniere-tickets", "Ouvrir un ticket");
  assert.match(e.description, /^Vous souhaitez contacter notre équipe \?/);
  assert.match(e.description, /Sélectionnez la raison de votre demande dans le menu ci-dessous et un ticket sera créé automatiquement\./);
  assert.ok(e.description.endsWith(`⚠️ Merci de ne pas utiliser les tickets pour des demandes d'aide liées à vos boutiques ou à la formation, utilisez plutôt le salon <#${SALON(2)}>.`));
  assert.equal(e.footer.text, "NOVA CLUB | E-commerce");
  assert.ok(!e.description.includes("{salon:"), "tous les salons sont remplacés");
  assert.equal(body.components.length, 1);
  const menu = body.components[0].components[0];
  assert.equal(menu.type, 3);
  assert.equal(menu.custom_id, "ticket:create");
  assert.equal(menu.placeholder, "Sélectionne la raison de ton ticket");
  assert.deepEqual(menu.options.map((o) => o.label), ["Support", "Problème d'accès", "Question sur la formation", "Autre", "Signaler un problème"]);
  assert.equal(menu.options.at(-1).emoji.name, "🚨"); // rubrique citée dans le règlement
  assert.ok(!buttons(body).some((b) => b.type === 2)); // plus de bouton « Ouvrir un ticket »
});

test("salons : résolus par leur nom (emoji et séparateur ignorés, accents compris), types texte/annonces seulement", async () => {
  const { body } = await publish("panel-faq");
  const d = body.embeds[0].description;
  assert.ok(d.includes(`<#${SALON(2)}>`)); // ouvrir-un-ticket → alias de « questions-aide » dans config.json
  assert.ok(d.includes(`<#${SALON(3)}>`)); // résultats-élèves ← « 💰｜résultats-élèves »
  assert.ok(d.includes(`<#${SALON(4)}>`)); // témoignages
  assert.ok(!d.includes("900000000000000002")); // le salon vocal « discussion » est ignoré
  assert.equal(calls.filter((c) => c.method === "GET" && /\/guilds\/\d+\/channels$/.test(c.url)).length, 1); // une seule requête
});

test("salons : un identifiant dans config.json (salons) prime sur la recherche par nom", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  config.salons["ouvrir-un-ticket"] = "222222222222222222";
  try {
    const { body } = await publish("panel-reglement");
    assert.ok(body.embeds[0].description.includes("<#222222222222222222>"));
  } finally {
    config.salons["ouvrir-un-ticket"] = "questions-aide";
  }
});

test("salons : « ouvrir-un-ticket » pointe vers questions-aide (alias), « règlement » est trouvé par son nom", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  assert.equal(config.salons["ouvrir-un-ticket"], "questions-aide");
  assert.equal(config.salons["règlement"], ""); // l'ancien identifiant désignait en réalité « commence-ici »
  const { body } = await publish("panel-infos");
  const d = body.embeds[0].description;
  assert.ok(d.includes("Merci de lire le règlement → <#1111000000000000010>"));
  assert.ok(d.includes(`Pour contacter notre équipe → <#${SALON(2)}>`));
  assert.ok(!d.includes("#ouvrir-un-ticket"));
});

test("salons : alias vide → le salon est cherché sous son propre nom", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  config.salons["ouvrir-un-ticket"] = "";
  try {
    const { body } = await publish("panel-reglement");
    assert.ok(body.embeds[0].description.includes(`<#${SALON(6)}>`)); // « ✉️｜ouvrir-un-ticket »
  } finally {
    config.salons["ouvrir-un-ticket"] = "questions-aide";
  }
});

test("salons : l'ancien réglage tickets.questions_channel_id reste utilisé pour le salon des questions", () =>
  withQuestionsChannel(async () => {
    const { body } = await publish("panel-tickets");
    assert.ok(body.embeds[0].description.includes("<#123456789012345678>"));
  }));

test("salons : tous les identifiants renseignés → aucune requête vers la liste des salons", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = { ...config.salons };
  for (const n of ["règlement", "ouvrir-un-ticket"]) config.salons[n] = "333333333333333333";
  try {
    await publish("panel-reglement");
    assert.ok(!calls.some((c) => /\/guilds\/\d+\/channels$/.test(c.url)));
  } finally {
    Object.assign(config.salons, old);
  }
});

test("salons : salon introuvable → texte simple et avertissement clair, le panneau est quand même publié", async () => {
  route("GET", /\/guilds\/\d+\/channels$/, () => jsonRes(CHANNELS.filter((c) => !/questions-aide/.test(c.name))));
  const { body, edit } = await publish("panel-reglement");
  assert.ok(body.embeds[0].description.includes("**#ouvrir-un-ticket**"));
  assert.match(edit, /Salon\(s\) introuvable\(s\) : #ouvrir-un-ticket/);
});

test("salons : la liste des salons est illisible → panneau publié en texte simple, avertissement", async () => {
  route("GET", /\/guilds\/\d+\/channels$/, () => jsonRes({ code: 50001, message: "Missing Access" }, 403));
  const { body, edit } = await publish("panel-reglement");
  assert.ok(body.embeds[0].description.includes("**#ouvrir-un-ticket**"));
  assert.match(edit, /introuvable/);
});

test("salons : /panel-formation, /panel-outils et /panel-autopilot n'ont pas de salon cité, donc aucune requête de plus", async () => {
  for (const cmd of ["panel-formation", "panel-outils", "panel-autopilot"]) {
    await publish(cmd);
    assert.ok(!calls.some((c) => /\/guilds\/\d+\/channels$/.test(c.url)), cmd);
  }
});

test("/panel-formation : encadré de texte, puis vidéo + bouton lien dans un 2e message", async () => {
  const { body, posts } = await publish("panel-formation");
  assert.equal(posts.length, 2);
  assert.equal(body.embeds.length, 1); // plus d'encadré image : la vidéo la remplace
  assert.equal(body.components, undefined); // le bouton est sous la vidéo
  const e = assertLayout(body, "banniere-formation", "🔥 Formation dropshipping eBay & Etsy");
  // Texte : 2 formations complémentaires, détail eBay / Etsy, prix, lien, groupe, mises à jour, bonus
  assert.match(e.description, /^🇫🇷 Découvre nos \*\*2 formations complémentaires\*\* pour vendre en dropshipping sur \*\*eBay\*\* et sur \*\*Etsy\*\*/);
  assert.ok(!e.description.includes("37 vidéos")); // pas de ligne de total dans cette version
  assert.match(e.description, /Prix : \*\*297 €\*\* \(paiement unique\)/);
  assert.match(e.description, /Lien : \[découvrir la formation\]\(https:\/\/novaclub\.eu\)/);
  assert.match(e.description, /📦 \*\*Formation eBay\*\* : 5 modules · 27 vidéos · ~4h15/);
  assert.match(e.description, /🧡 \*\*Formation Etsy\*\* : 4 modules · 10 vidéos · ~2h00/);
  assert.match(e.description, /Tu pars de zéro/);
  assert.match(e.description, /👥 \*\*Groupe Discord privé\*\* réservé aux élèves/);
  assert.match(e.description, /🔄 \*\*Mises à jour gratuites à vie\*\*/);
  assert.match(e.description, /🎁 Bonus : \*\*1 mois offert\*\* de notre bot \*\*Nova Autopilot\*\*, puis 97 €\/mois ou 247 €\/trimestre, sans engagement\./);
  assert.ok(e.description.endsWith("sans engagement.")); // le pied de page est un vrai footer, pas une ligne du texte
  assert.ok(!e.description.includes("[À COMPLÉTER]"));
  // pied de page : texte + logo (photo de profil du bot)
  assert.deepEqual(e.footer, { text: "NOVA CLUB | E-commerce", icon_url: "https://cdn.discordapp.com/avatars/400000000000000004/abc123.png?size=64" });
  // 2e message : la vidéo en pièce jointe (lecteur natif) et le bouton lien dessous
  const v = posts[1];
  assert.deepEqual(v.attachments, [{ id: 0, filename: "decouverte-formation.mp4" }]);
  assert.equal(v.__file.name, "decouverte-formation.mp4");
  assert.equal(v.__file.type, "video/mp4");
  assert.equal(v.content, undefined);
  assert.equal(v.embeds, undefined);
  assert.deepEqual(v.allowed_mentions, { parse: [] });
  const btn = v.components[0].components[0];
  assert.equal(btn.style, 5);
  assert.equal(btn.label, "Découvrir la formation");
  assert.equal(btn.emoji.name, "🚀");
  assert.equal(btn.url, "https://novaclub.eu");
  assert.deepEqual(assetCalls, [`/${hautFile("banniere-formation")}`, "/decouverte-formation.mp4"]);
});

test("/panel-formation : le bouton lien n'est que dans le message de la vidéo", async () => {
  const { posts } = await publish("panel-formation");
  assert.equal(posts[0].components, undefined);
  assert.equal(posts[1].components.length, 1);
});

test("/panel-formation, video_mode « image » : retour en arrière (image dans un 2e encadré, bouton sous le message)", () =>
  withVideoMode("image", async () => {
    const { body, posts } = await publish("panel-formation");
    assert.equal(posts.length, 1);
    assert.equal(body.embeds.length, 2);
    assert.equal(body.embeds[1].color, ORANGE);
    assert.match(body.embeds[1].image.url, /decouverte-formation\.png\?v=4$/);
    assert.equal(buttons(body)[0].url, "https://novaclub.eu");
    assert.deepEqual(assetCalls, [`/${hautFile("banniere-formation")}`]); // pas de vidéo lue
  }));

test("/panel-formation : sans video_url → image de découverte (comme avant)", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = config.formation.video_url;
  config.formation.video_url = "";
  try {
    const { posts } = await publish("panel-formation");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].embeds.length, 2);
  } finally {
    config.formation.video_url = old;
  }
});

// Vidéo : vérifications avant l'envoi, et retour de Discord
test("vidéo : rien n'est publié si le fichier .mp4 est absent de public/", async () => {
  assets.missing.add("/decouverte-formation.mp4");
  const { posts, edit } = await publish("panel-formation");
  assert.equal(posts.length, 0); // pas même le 1er message
  assert.match(edit, /Vidéo introuvable dans public\/ : decouverte-formation\.mp4/);
});

test("vidéo : trop lourde pour le serveur → message clair, rien n'est publié", async () => {
  await send({ type: 2, member: admin, channel_id: "1", attachment_size_limit: 10, app_permissions: String(BASE_PERMS), data: { name: "panel-formation" } });
  assert.match(JSON.parse(originalEdit().body).content, /banniere-formation-haut|La vidéo|L'image/);
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.endsWith("/messages")));
});

test("vidéo : permission « Joindre des fichiers » manquante → message clair, rien n'est publié", async () => {
  await send({ type: 2, member: admin, channel_id: "1", app_permissions: String(BASE_PERMS & ~ATTACH), data: { name: "panel-formation" } });
  assert.match(JSON.parse(originalEdit().body).content, /« Joindre des fichiers »/);
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.endsWith("/messages")));
});

test("vidéo : Discord refuse le 2e message → le message d'erreur le dit", async () => {
  let n = 0;
  route("POST", /999000000000000000\/messages$/, () => (++n === 1 ? jsonRes({ id: "1" }) : jsonRes({ code: 40005, message: "Request entity too large" }, 413)));
  const { edit } = await publish("panel-formation");
  assert.match(edit, /Le panneau est publié, mais l'envoi de la vidéo a échoué/);
});

test("vidéo : le retour de Discord confirme video/mp4 (dimensions, durée, poids)", async () => {
  let n = 0;
  route("POST", /999000000000000000\/messages$/, (call) => {
    n++;
    if (n === 1) return jsonRes({ id: "1", attachments: [{ filename: "banniere.gif", content_type: "image/gif", flags: 1 << 5, size: 2000 }] });
    return jsonRes({ id: "2", attachments: [{ filename: "decouverte-formation.mp4", content_type: "video/mp4", width: 1280, height: 720, duration_secs: 72.4, size: 12.5 * 1024 * 1024 }] });
  });
  route("GET", /999000000000000000\/messages\/1$/, () => jsonRes({ id: "1", attachments: [{ filename: "banniere.gif", content_type: "image/gif", flags: 1 << 5, size: 2000 }] }));
  const { edit } = await publish("panel-formation");
  assert.match(edit, /🎬 decouverte-formation\.mp4 : vidéo reconnue par Discord \(video\/mp4, 1280×720, 1 min 12 s, 12,5 Mo\)/);
});

test("vidéo : un fichier reconnu autre que video/mp4 est signalé", async () => {
  let n = 0;
  route("POST", /999000000000000000\/messages$/, () => (++n === 1 ? jsonRes({ id: "1" }) : jsonRes({ id: "2", attachments: [{ filename: "decouverte-formation.mp4", content_type: "video/quicktime", size: 1000 }] })));
  const { edit } = await publish("panel-formation");
  assert.match(edit, /« video\/quicktime » au lieu de video\/mp4/);
});


test("/panel-outils : les 7 outils du serveur, avec leurs liens", async () => {
  const { body } = await publish("panel-outils");
  const e = assertLayout(body, "banniere-outils", "Outils indispensables pour votre business");
  const d = e.description;
  assert.equal(d.match(/^[^\n]+ \*\*[^*]+\*\* : /gm).length, 7);
  assert.ok(d.includes("💼 **LegalPlace** : pour lancer ton statut auto-entrepreneur et obtenir ton KBIS facilement et rapidement, sans paperasse.\n→ [Créer sa micro-entreprise](https://www.legalplace.fr/)"));
  assert.ok(d.includes("→ [20 $ de crédit offerts en cliquant ici](https://app.alura.io/sign-up?id=1109527)"));
  assert.ok(d.includes("→ [Télécharger dès maintenant](https://www.adspower.com/share/OoNKeb)"));
  assert.ok(d.includes("→ [Créer un compte dès maintenant](https://decodo.com/deals/residential-offer?utm_medium=affiliate&utm_source=NovaClub&fpr=novaclub)"));
  assert.ok(d.includes("💬 **ChatGPT** : le top pour rédiger tes fiches produits"));
  assert.ok(d.includes("→ [Essayer maintenant](https://ltx.studio/)"));
  assert.ok(d.includes("📦 **Parcels** : pour suivre tous tes colis en un seul endroit"));
  assert.ok(d.includes("→ [Suivre mes colis](https://parcelsapp.com/fr)"));
  assert.equal(e.footer.text, "NOVA CLUB | E-commerce");
  assert.ok(!e.description.includes("{salon:"), "tous les salons sont remplacés");
});

test("/panel-faq : 10 questions du serveur, salons cliquables", async () => {
  const { body } = await publish("panel-faq");
  const e = assertLayout(body, "banniere-faq", "Foire aux questions — Nova Club");
  assert.equal(e.description.match(/^\*\*▸ /gm).length, 10);
  for (const q of [
    "J'ai une application / un SaaS et j'aimerais faire une collaboration avec Nova Club, comment faire ?",
    "Qu'est-ce que le dropshipping ?",
    "C'est mieux de commencer par eBay ou Etsy ?",
    "Est-ce vraiment autorisé de faire du dropshipping sur Etsy ?",
    "Comment se lancer ?",
    "Est-ce que les membres de la formation ont de bons résultats ?",
    "Puis-je supprimer mes produits pour changer de niche ?",
    "Combien de temps par jour faut-il consacrer à Nova Club ?",
    "L'accès à la formation et au bot est-il immédiat après l'achat ?",
    "Le support est-il vraiment réactif ?",
  ]) {
    assert.ok(e.description.includes(`**▸ ${q}**`), q);
  }
  assert.ok(e.description.includes(`le bon canal est d'ouvrir un ticket dans <#${SALON(2)}>`));
  assert.ok(e.description.includes(`partagés publiquement dans le salon <#${SALON(3)}>`));
  assert.ok(e.description.includes(`les vidéos témoignages dans <#${SALON(4)}>`));
  assert.ok(e.description.includes("• l'intégralité des vidéos (eBay + Etsy + bonus)\n• le bot Nova Autopilot"));
  assert.equal(e.footer.text, "NOVA CLUB | E-commerce");
  assert.ok(!e.description.includes("{salon:"), "tous les salons sont remplacés");
});

test("/panel-autopilot : présentation, bouton lien, aucune promesse de gains", async () => {
  const { body } = await publish("panel-autopilot");
  const e = assertLayout(body, "banniere-autopilot", "🤖 Nova Autopilot");
  for (const word of ["Repère les best-sellers", "Crée tes fiches produit", "Passe tes commandes", "Renvoie les suivis"]) assert.match(e.description, new RegExp(word));
  assert.match(e.description, /1 mois offert\*\* avec la formation, puis \*\*97 €\/mois\*\* ou \*\*247 €\/trimestre\*\*, sans engagement/);
  assert.ok(e.description.includes("https://novaclub.eu/connexion.html")); // accès : connexion avec Discord
  assert.match(e.description, /ne garantit aucun résultat ni aucun revenu/);
  assert.equal(buttons(body)[0].url, "https://novaclub.eu/#autopilot");
});

test("une image remplacée change d'adresse quand images_version change", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const { imageUrl } = await import("../src/panels.js");
  const old = config.images_version;
  config.images_version = "5";
  assert.equal(imageUrl("https://x.example/a.gif"), "https://x.example/a.gif?v=5");
  config.images_version = "";
  assert.equal(imageUrl("https://x.example/a.gif"), "https://x.example/a.gif");
  config.images_version = old;
});

test("position « encadre » : GIF d'encadré reconnu animé par Discord", () =>
  withPosition("encadre", async () => {
    route("POST", /999000000000000000\/messages/, (call) => {
      const sent = parseBody(call.body);
      sent.embeds[0].image = { ...sent.embeds[0].image, content_type: "image/gif", width: 600, height: 200, flags: 1 << 5 };
      return jsonRes(sent);
    });
    const { edit } = await publish("panel-faq");
    assert.match(edit, /banniere-faq\.gif : GIF animé reconnu/);
  }));

test("position « encadre » : GIF reconnu mais non animé signalé", () =>
  withPosition("encadre", async () => {
    route("POST", /999000000000000000\/messages/, (call) => {
      const sent = parseBody(call.body);
      sent.embeds[0].image = { ...sent.embeds[0].image, content_type: "image/gif", width: 600, height: 200, flags: 0 };
      return jsonRes(sent);
    });
    const { edit } = await publish("panel-faq");
    assert.match(edit, /pas signalé comme animé/);
  }));

// Position « haut » : Discord crée l'aperçu de l'adresse après coup, le bot relit donc le message.
const unfurlRoutes = (unfurl) => {
  route("POST", /999000000000000000\/messages$/, (call) => jsonRes({ id: "888000000000000000", ...parseBody(call.body) }));
  route("GET", /999000000000000000\/messages\/888000000000000000$/, (call) => {
    const posted = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/messages")).body);
    return jsonRes({ id: "888000000000000000", ...posted, embeds: [...(unfurl ? [unfurl(posted.content)] : []), ...posted.embeds] });
  });
};

test("position « haut » : le bot relit le message et confirme le GIF animé", () =>
  withPosition("haut", async () => {
    unfurlRoutes((url) => ({ type: "image", url, thumbnail: { url, width: 800, height: 200, flags: 1 << 5 } }));
    const { edit, body } = await publish("panel-faq");
    assert.match(edit, /banniere-faq-haut\.gif : GIF animé reconnu/);
    assert.equal(calls.filter((c) => c.method === "GET" && c.url.includes("/messages/888")).length, 1);
    assert.equal(body.content, `${HOST}banniere-faq-haut.gif?v=4`);
  }));

test("position « haut » : aperçu pas encore créé par Discord → message d'attente", () =>
  withPosition("haut", async () => {
    unfurlRoutes(null);
    const { edit } = await publish("panel-faq");
    assert.match(edit, /banniere-faq-haut\.gif : Discord n'a pas encore affiché la bannière du haut/);
  }));

test("position « haut » : l'aperçu d'un autre lien du texte n'est pas pris pour la bannière", () =>
  withPosition("haut", async () => {
    unfurlRoutes(() => ({ type: "image", url: "https://autre.example/x.gif", thumbnail: { width: 1, flags: 1 << 5 } }));
    const { edit } = await publish("panel-faq");
    assert.doesNotMatch(edit, /GIF animé reconnu/);
    assert.match(edit, /pas encore affiché/);
  }));

// Mode par défaut « haut_encadre » : Discord lit l'image du premier encadré dès la publication (pas de relecture).
test("position « haut_encadre » : la bannière du premier encadré est reconnue animée, sans relire le message", () => withPosition("haut_encadre", async () => {
  route("POST", /999000000000000000\/messages$/, (call) => {
    const sent = parseBody(call.body);
    sent.embeds[0].image = { ...sent.embeds[0].image, content_type: "image/gif", width: 800, height: 120, flags: 1 << 5 };
    return jsonRes({ id: "888000000000000000", ...sent });
  });
  const { edit } = await publish("panel-faq");
  assert.match(edit, /banniere-faq-haut\.gif : GIF animé reconnu/);
  assert.ok(!calls.some((c) => c.method === "GET" && /\/messages\//.test(c.url))); // pas de relecture du message
}));

test("tous les panneaux respectent les limites de Discord", async () => {
  await withQuestionsChannel(async () => {
    const { PANELS } = await import("../src/panels.js");
    for (const [name, panel] of Object.entries(PANELS)) {
      const msg = panel.build();
      assert.ok(msg.embeds.length <= 10, name);
      let total = 0;
      for (const e of msg.embeds) {
        assert.ok((e.title ?? "").length <= 256, `${name} : titre trop long`);
        assert.ok((e.description ?? "").length <= 4096, `${name} : description trop longue`);
        total += (e.title ?? "").length + (e.description ?? "").length;
      }
      assert.ok(total <= 6000, `${name} : trop de texte`);
      assert.ok((msg.components ?? []).length <= 5, name);
    }
  });
});

test("un texte trop long est refusé avec un message clair", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = config.faq.questions[0].answer;
  config.faq.questions[0].answer = "x".repeat(4100);
  try {
    const { edit, body } = await publish("panel-faq");
    assert.equal(body, undefined);
    assert.match(edit, /trop long pour Discord/);
  } finally {
    config.faq.questions[0].answer = old;
  }
});

test("/annonce : réservé aux administrateurs", async () => {
  const r = await send({ type: 2, member, channel_id: "1", data: { name: "annonce" } });
  assert.match(r.data.data.content, /administrateurs/);
});

test("/annonce : ouvre un formulaire Titre + Texte, sans texte d'exemple", async () => {
  const r = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce" } });
  assert.equal(r.data.type, 9);
  const fields = r.data.data.components.map((c) => c.component);
  assert.deepEqual(r.data.data.components.map((c) => c.label), ["Titre", "Texte"]);
  assert.equal(fields[0].style, 1);
  assert.equal(fields[1].style, 2);
  assert.equal(fields[1].max_length, 4000);
  assert.ok(fields.every((f) => f.required && !f.placeholder && !f.value));
  assert.ok(r.data.data.custom_id.length <= 100);
  assert.equal(calls.length, 0);
});

test("/annonce : ping sur un rôle sans rôle choisi → erreur claire", async () => {
  const r = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "ping", type: 3, value: "role" }] } });
  assert.match(r.data.data.content, /option « role »/);
});

const submitAnnonce = (customId, titre, texte, who = admin) =>
  send({
    type: 5,
    member: who,
    channel_id: "1",
    data: {
      custom_id: customId,
      components: [
        { type: 18, id: 1, component: { type: 4, id: 2, custom_id: "titre", value: titre } },
        { type: 18, id: 3, component: { type: 4, id: 4, custom_id: "texte", value: texte } },
      ],
    },
  });

test("/annonce : options → formulaire → publication (bannière par défaut, sans ping)", async () => {
  const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "salon", type: 7, value: "999000000000000000" }] } });
  calls = [];
  const r = await submitAnnonce(modal.data.data.custom_id, "Titre de test", "**Gras** et une liste :\n- un\n- deux");
  assert.equal(r.data.type, 5);
  const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/999000000000000000/messages"));
  const body = parseBody(post.body);
  const e = assertLayout(body, "banniere-annonce", "Titre de test");
  assert.equal(e.description, "**Gras** et une liste :\n- un\n- deux"); // texte de l'annonce, rien d'ajouté
  assert.equal(body.content, undefined); // pas de ping : aucun contenu texte
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.match(JSON.parse(originalEdit().body).content, /<#999000000000000000>/);
});

test("/annonce : salon par défaut = salon actuel, image choisie, @everyone", async () => {
  const modal = await send({
    type: 2, member: admin, channel_id: "1",
    data: { name: "annonce", options: [{ name: "ping", type: 3, value: "everyone" }, { name: "image", type: 3, value: "outils" }] },
  });
  calls = [];
  await submitAnnonce(modal.data.data.custom_id, "T", "Texte");
  const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages"));
  const body = parseBody(post.body);
  assert.deepEqual(body.attachments, [{ id: 0, filename: "banniere.gif" }]); // la bannière choisie est jointe
  assert.equal(assetCalls.at(-1), "/banniere-outils-haut.gif");
  assert.equal(body.embeds.length, 1);
  assert.equal(body.embeds[0].image, undefined);
  assert.equal(body.content, "@everyone"); // le ping reste dans le contenu du message
  assert.deepEqual(body.allowed_mentions, { parse: ["everyone"] });
  assert.match(JSON.parse(originalEdit().body).content, /Mentionner @everyone/);
});

test("/annonce : ping d'un rôle précis, image « aucune »", async () => {
  const modal = await send({
    type: 2, member: admin, channel_id: "1",
    data: { name: "annonce", options: [{ name: "ping", type: 3, value: "role" }, { name: "role", type: 8, value: "555000000000000000" }, { name: "image", type: 3, value: "aucune" }] },
  });
  calls = [];
  await submitAnnonce(modal.data.data.custom_id, "T", "Texte");
  const body = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")).body);
  assert.equal(body.content, "<@&555000000000000000>");
  assert.deepEqual(body.allowed_mentions, { roles: ["555000000000000000"] });
  assert.equal(body.embeds.length, 1); // image « aucune » : pas d'encadré de bannière
  assert.equal(body.embeds[0].image, undefined);
});

test("/annonce : un rôle donné sans ping explicite est mentionné", async () => {
  const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "role", type: 8, value: "555000000000000000" }] } });
  assert.match(modal.data.data.custom_id, /\|role\|555000000000000000\|/);
});

test("/annonce : formulaire envoyé par un non-administrateur ou vide → refusé", async () => {
  const id = "annonce|-|none|-|annonce";
  const refused = await submitAnnonce(id, "T", "x", member);
  assert.match(refused.data.data.content, /administrateurs/);
  assert.equal(calls.length, 0);
  await submitAnnonce(id, "   ", "x");
  assert.match(JSON.parse(originalEdit().body).content, /ne peuvent pas être vides/);
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.endsWith("/messages")));
});

test("bouton du règlement : donne le rôle", async () => {
  await send({ type: 3, member, data: { custom_id: "rules:accept", component_type: 2 } });
  assert.ok(calls.some((c) => c.method === "PUT" && c.url.endsWith(`/members/${USER.id}/roles/500000000000000005`)));
});

test("bouton du règlement : erreur claire si le rôle du bot est trop bas", async () => {
  route("PUT", /roles/, () => jsonRes({ code: 50013, message: "Missing Permissions" }, 403));
  await send({ type: 3, member, data: { custom_id: "rules:accept", component_type: 2 } });
  assert.match(JSON.parse(originalEdit().body).content, /au-dessus/);
});

test("le bouton « Ouvrir un ticket » des anciens panneaux renvoie vers le menu", async () => {
  const r = await send({ type: 3, member, data: { custom_id: "ticket:open", component_type: 2 } });
  assert.match(r.data.data.content, /menu/);
  assert.equal(calls.length, 0);
});

test("une raison inconnue est refusée sans rien créer", async () => {
  const r = await send({ type: 3, member, data: { custom_id: "ticket:create", component_type: 3, values: ["pirate"] } });
  assert.match(r.data.data.content, /Catégorie inconnue/);
  assert.equal(calls.length, 0);
});

test("cycle complet : menu, ouverture, doublon, prise en charge, fermeture", async () => {
  route("POST", /\/guilds\/\d+\/channels$/, () => jsonRes({ id: "910000000000000000", name: "ticket-elodie-test" }));
  route("GET", /\/channels\/910000000000000000$/, () => jsonRes({ id: "910000000000000000" }));
  route("GET", /\/messages\?limit=100$/, () =>
    jsonRes(
      Array.from({ length: 100 }, (_, i) => ({
        id: String(2000 - i),
        content: `msg ${200 - i}`,
        timestamp: new Date().toISOString(),
        author: USER,
        attachments: [],
        embeds: [],
      })),
    ),
  );
  route("GET", /before=/, () =>
    jsonRes([{ id: "1", content: "premier", timestamp: new Date().toISOString(), author: USER, attachments: [], embeds: [] }]),
  );

  // 1-2. Choisir une raison dans le menu crée directement le ticket
  const sel = await send({ type: 3, member, message: { flags: 0 }, data: { custom_id: "ticket:create", component_type: 3, values: ["acces"] } });
  assert.equal(sel.data.type, 7); // le menu est remis à zéro, l'encadré n'est pas touché
  assert.equal(sel.data.data.embeds, undefined);
  assert.equal(sel.data.data.components[0].components[0].custom_id, "ticket:create");
  const create = JSON.parse(calls.find((c) => /\/guilds\/\d+\/channels$/.test(c.url)).body);
  assert.equal(create.name, "ticket-elodie-test");
  assert.equal(create.parent_id, "700000000000000007");
  assert.deepEqual(create.permission_overwrites.map((o) => o.id), [GUILD, USER.id, "600000000000000006", APP]);
  assert.equal(kv.get(`open:${GUILD}:${USER.id}`), "910000000000000000");
  assert.match(followUps().at(-1).content, /<#910000000000000000>/);
  assert.equal(followUps().at(-1).flags, 64);
  assert.match(JSON.parse(calls.find((c) => c.url.endsWith("/channels/910000000000000000/messages")).body).embeds[0].title, /Problème d'accès/);

  // 3. Une seule demande ouverte (y compris depuis un ancien panneau)
  calls = [];
  const old = await send({ type: 3, member, message: { flags: V2 }, data: { custom_id: "ticket:category", component_type: 3, values: ["support"] } });
  assert.equal(old.data.type, 6); // ancien panneau : on n'y touche pas
  assert.match(followUps().at(-1).content, /déjà une demande ouverte/);
  assert.ok(!calls.some((c) => c.method === "POST" && /\/guilds\/\d+\/channels$/.test(c.url)));

  // 4. "Je m'en occupe" : refusé pour un membre, accepté pour le staff
  const ticketChannel = { id: "910000000000000000", name: "ticket-elodie-test", parent_id: "700000000000000007" };
  const msg = { embeds: [{ title: "Ticket" }] };
  const refused = await send({ type: 3, member, channel_id: ticketChannel.id, channel: ticketChannel, message: msg, data: { custom_id: "ticket:claim" } });
  assert.match(refused.data.data.content, /Seule l'équipe/);
  const claimed = await send({ type: 3, member: staffMember, channel_id: ticketChannel.id, channel: ticketChannel, message: msg, data: { custom_id: "ticket:claim" } });
  assert.equal(claimed.data.type, 7);
  assert.equal(claimed.data.data.components[0].components[1].disabled, true);
  assert.equal(JSON.parse(kv.get("chan:910000000000000000")).claimedBy.id, STAFF.id);

  // 5. Fermeture avec confirmation
  const confirm = await send({ type: 3, member, channel_id: ticketChannel.id, channel: ticketChannel, data: { custom_id: "ticket:close" } });
  assert.equal(confirm.data.data.flags, 64);
  calls = [];
  const closing = await send({ type: 3, member, channel_id: ticketChannel.id, channel: ticketChannel, data: { custom_id: "ticket:close-confirm" } });
  assert.equal(closing.data.type, 7);
  const upload = calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/800000000000000008/messages"));
  assert.ok(upload.body instanceof FormData);
  const text = await upload.body.get("files[0]").text();
  assert.match(text, /msg 101/);
  assert.match(text, /premier/);
  assert.equal(text.split("\n").filter((l) => l.startsWith("[")).length, 101);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/channels/910000000000000000")));
  assert.equal(kv.size, 0);
  const external = calls.length;
  assert.ok(external <= 10, `trop de sous-requêtes : ${external}`);
});

test("la fermeture refuse un salon hors de la catégorie des tickets", async () => {
  const ch = { id: "5", name: "general", parent_id: "123" };
  await send({ type: 3, member, channel_id: "5", channel: ch, data: { custom_id: "ticket:close-confirm" } });
  assert.ok(!calls.some((c) => c.method === "DELETE"));
  assert.match(JSON.parse(originalEdit().body).content, /pas un ticket/);
});

test("le salon n'est pas supprimé si la transcription échoue", async () => {
  route("GET", /messages/, () => jsonRes([]));
  route("POST", /800000000000000008\/messages/, () => jsonRes({ code: 50001, message: "Missing Access" }, 403));
  const ch = { id: "910000000000000000", name: "ticket-x", parent_id: "700000000000000007" };
  await send({ type: 3, member, channel_id: ch.id, channel: ch, data: { custom_id: "ticket:close-confirm" } });
  assert.ok(!calls.some((c) => c.method === "DELETE"));
  assert.match(JSON.parse(originalEdit().body).content, /PAS été supprimé/);
});

test("page d'accueil en ligne et 404 pour un fichier absent", async () => {
  const ctx = { waitUntil() {} };
  const home = await worker.fetch(new Request("https://bot.example/"), makeEnv(), ctx);
  assert.match(await home.text(), /en ligne ✅/);
  const missing = await worker.fetch(new Request("https://bot.example/absent.gif"), makeEnv(), ctx);
  assert.equal(missing.status, 404);
});

// ── Position de la bannière : retour en arrière avec banner_position: "encadre" ──
test("banner_position « encadre » : tous les panneaux reprennent l'ancienne bannière dans l'encadré", () =>
  withPosition("encadre", () =>
    withQuestionsChannel(async () => {
      const names = { "panel-infos": "informations", "panel-reglement": "reglement", "panel-tickets": "tickets", "panel-formation": "formation", "panel-outils": "outils", "panel-faq": "faq", "panel-autopilot": "autopilot" };
      for (const [cmd, n] of Object.entries(names)) {
        const { body } = await publish(cmd);
        assert.equal(body.content, undefined, cmd);
        assert.equal(body.embeds[0].image.url, `${HOST}banniere-${n}.gif?v=4`, cmd);
      }
    }),
  ));

test("banner_position « encadre » : /annonce met la bannière dans l'encadré et le ping seul dans le contenu", () =>
  withPosition("encadre", async () => {
    const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "ping", type: 3, value: "everyone" }] } });
    calls = [];
    await submitAnnonce(modal.data.data.custom_id, "T", "Texte");
    const body = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")).body);
    assert.equal(body.content, "@everyone");
    assert.equal(body.embeds[0].image.url, `${HOST}banniere-annonce.gif?v=4`);
  }));

const PANEL_NAMES = { "panel-infos": "informations", "panel-reglement": "reglement", "panel-tickets": "tickets", "panel-formation": "formation", "panel-outils": "outils", "panel-faq": "faq", "panel-autopilot": "autopilot" };

test("banner_position « haut_encadre » : tous les panneaux = encadré bannière seul + encadré habituel", () =>
  withPosition("haut_encadre", () => withQuestionsChannel(async () => {
    for (const [cmd, n] of Object.entries(PANEL_NAMES)) {
      const { body } = await publish(cmd);
      assert.equal(body.content, undefined, cmd);
      assert.deepEqual(body.embeds[0], { color: BAR, image: { url: `${HOST}${hautFile("banniere-" + n)}?v=4` } }, cmd);
      assert.ok(body.embeds[1].title && body.embeds[1].description, cmd);
      assert.equal(body.embeds[1].color, ORANGE, cmd);
      assert.equal(body.embeds[1].image, undefined, cmd);
    }
  })));

test("banner_position « haut_encadre » : menus et boutons restent sous le message", () =>
  withPosition("haut_encadre", () => withQuestionsChannel(async () => {
    const tickets = (await publish("panel-tickets")).body;
    assert.equal(tickets.components[0].components[0].custom_id, "ticket:create");
    const rules = (await publish("panel-reglement")).body;
    assert.equal(rules.components[0].components[0].custom_id, "rules:accept");
    const formation = (await publish("panel-formation")).posts[1]; // le bouton est sous la vidéo
    assert.equal(formation.components[0].components[0].url, "https://novaclub.eu");
  })));

test("banner_position « haut_encadre » : la couleur du 1er encadré est réglable (banner_embed_color)", () =>
  withPosition("haut_encadre", async (config) => {
    config.banner_embed_color = "#313338";
    try {
      const { body } = await publish("panel-faq");
      assert.equal(body.embeds[0].color, 0x313338);
    } finally {
      config.banner_embed_color = "#2B2D31";
    }
  }));

test("banner_position « haut » + video_mode « image » : /panel-formation garde decouverte-formation.png dans l'encadré", () =>
  withVideoMode("image", () => withPosition("haut", async () => {
    const { body } = await publish("panel-formation");
    assert.equal(body.embeds.length, 2);
    assert.equal(body.embeds[0].image, undefined);
    assert.equal(body.embeds[1].image.url, `${HOST}decouverte-formation.png?v=4`);
    assert.equal(body.content, `${HOST}${hautFile("banniere-formation")}?v=4`);
  })));

test("banner_position « haut » : tous les panneaux = adresse seule dans le contenu", () =>
  withPosition("haut", () =>
    withQuestionsChannel(async () => {
      for (const [cmd, n] of Object.entries(PANEL_NAMES)) {
        const { body } = await publish(cmd);
        assert.equal(body.content, `${HOST}${hautFile("banniere-" + n)}?v=4`, cmd);
        assert.equal(body.embeds[0].image === undefined || cmd === "panel-formation", true, cmd);
      }
    }),
  ));

test("banner_position « haut » : /annonce garde le ping avant l'adresse, sur une ligne séparée", () =>
  withPosition("haut", async () => {
    const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "ping", type: 3, value: "everyone" }] } });
    calls = [];
    await submitAnnonce(modal.data.data.custom_id, "T", "Texte");
    const body = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")).body);
    assert.equal(body.content, `@everyone\n${HOST}banniere-annonce-haut.gif?v=4`);
    assert.deepEqual(body.allowed_mentions, { parse: ["everyone"] });
  }));

test("banner_position « haut_encadre » : /annonce sans image choisie → bannière par défaut, ping dans le contenu", () => withPosition("haut_encadre", async () => {
  const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "role", type: 8, value: "555000000000000000" }] } });
  calls = [];
  await submitAnnonce(modal.data.data.custom_id, "Titre", "Texte");
  const body = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")).body);
  assert.equal(body.content, "<@&555000000000000000>");
  assert.deepEqual(body.allowed_mentions, { roles: ["555000000000000000"] });
  assert.deepEqual(body.embeds[0], { color: BAR, image: { url: `${HOST}banniere-annonce-haut.gif?v=4` } });
  assert.equal(body.embeds[1].title, "Titre");
  assert.equal(body.embeds[1].color, ORANGE);
}));

test("banner_position invalide → message clair, rien n'est publié", () =>
  withPosition("dessous", async () => {
    const { body, edit } = await publish("panel-faq");
    assert.equal(body, undefined);
    assert.match(edit, /« banner_position » doit valoir "fichier", "haut_encadre", "haut" ou "encadre"/);
  }));

test("le menu des tickets est remis à zéro sans toucher au message (bannière et encadré conservés)", async () => {
  route("POST", /\/guilds\/\d+\/channels$/, () => jsonRes({ id: "910000000000000000" }));
  const r = await send({ type: 3, member, message: { flags: 0 }, data: { custom_id: "ticket:create", component_type: 3, values: ["support"] } });
  assert.equal(r.data.type, 7);
  assert.equal(r.data.data.content, undefined); // seul le menu est renvoyé : le contenu et l'encadré restent
  assert.equal(r.data.data.embeds, undefined);
});

// ── Mode « fichier » (défaut) : GIF « -haut » envoyé comme pièce jointe ──────
test("« fichier » est le mode par défaut", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  assert.equal(config.banner_position, "fichier");
});

test("« fichier » : tous les panneaux = pièce jointe en multipart, un seul encadré de texte, aucun lien d'image", () =>
  withQuestionsChannel(async () => {
    for (const [cmd, n] of Object.entries(PANEL_NAMES)) {
      const { body } = await publish(cmd);
      const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/999000000000000000/messages"));
      assert.ok(post.body instanceof FormData, cmd); // multipart/form-data
      assert.deepEqual(body.attachments, [{ id: 0, filename: "banniere.gif" }], cmd);
      assert.equal(body.__file.name, "banniere.gif", cmd);
      assert.equal(body.__file.type, "image/gif", cmd);
      assert.deepEqual(new Uint8Array(await body.__file.arrayBuffer()), GIF_BYTES, cmd); // octets lus dans ASSETS
      assert.deepEqual(assetCalls, cmd === "panel-formation" ? [`/${hautFile("banniere-" + n)}`, "/decouverte-formation.mp4"] : [`/${hautFile("banniere-" + n)}`], cmd);
      assert.equal(body.content, undefined, cmd); // pas de texte, donc pas de lien
      assert.equal(body.embeds.length, 1, cmd);
      assert.equal(body.embeds[0].color, ORANGE, cmd);
      assert.equal(body.embeds[0].image, undefined, cmd);
    }
  }));

test("« fichier » : aucune requête vers une URL d'image externe (lecture par le binding ASSETS)", async () => {
  await publish("panel-faq");
  assert.ok(calls.every((c) => !c.url.includes("novaclub.workers.dev")));
  assert.deepEqual(assetCalls, ["/banniere-faq-haut.gif"]);
});

test("« fichier » : menus et boutons restent sous le message (dans payload_json)", () =>
  withQuestionsChannel(async () => {
    const tickets = (await publish("panel-tickets")).body;
    assert.equal(tickets.components[0].components[0].custom_id, "ticket:create");
    const rules = (await publish("panel-reglement")).body;
    assert.equal(rules.components[0].components[0].custom_id, "rules:accept");
    const formation = (await publish("panel-formation")).posts[1]; // vidéo + bouton lien
    assert.equal(formation.components[0].components[0].url, "https://novaclub.eu");
    assert.equal(formation.__file.type, "video/mp4");
  }));

test("« fichier » : /annonce garde le ping dans le contenu, la bannière est jointe", async () => {
  const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "role", type: 8, value: "555000000000000000" }] } });
  calls = [];
  await submitAnnonce(modal.data.data.custom_id, "Titre", "Texte");
  const body = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")).body);
  assert.equal(body.content, "<@&555000000000000000>");
  assert.deepEqual(body.allowed_mentions, { roles: ["555000000000000000"] });
  assert.deepEqual(body.attachments, [{ id: 0, filename: "banniere.gif" }]);
  assert.equal(assetCalls.at(-1), "/banniere-annonce-haut.gif");
  assert.equal(body.embeds.length, 1);
  assert.equal(body.embeds[0].title, "Titre");
});

test("« fichier » : /annonce sans image → message JSON classique, aucune lecture de fichier", async () => {
  const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce", options: [{ name: "image", type: 3, value: "aucune" }] } });
  calls = [];
  await submitAnnonce(modal.data.data.custom_id, "T", "Texte");
  const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages"));
  assert.equal(typeof post.body, "string");
  assert.equal(JSON.parse(post.body).attachments, undefined);
  assert.deepEqual(assetCalls, []);
});

// Relecture du message après publication
const readBackRoutes = (attachment) => {
  route("POST", /999000000000000000\/messages$/, () => jsonRes({ id: "888000000000000000" }));
  route("GET", /999000000000000000\/messages\/888000000000000000$/, () => jsonRes({ id: "888000000000000000", attachments: attachment ? [attachment] : [] }));
};
const ATT = { id: "1", filename: "banniere.gif", content_type: "image/gif", size: 2 * 1024 * 1024, width: 800, height: 120 };

test("« fichier » : relit le message et confirme une pièce jointe image/gif animée", async () => {
  readBackRoutes({ ...ATT, flags: 1 << 5 });
  const { edit } = await publish("panel-faq");
  assert.equal(calls.filter((c) => c.method === "GET" && c.url.endsWith("/messages/888000000000000000")).length, 1);
  assert.match(edit, /banniere\.gif : pièce jointe reconnue par Discord \(image\/gif, animée, 2,0 Mo\)/);
});

test("« fichier » : GIF reconnu mais non signalé animé", async () => {
  readBackRoutes({ ...ATT, flags: 0 });
  const { edit } = await publish("panel-faq");
  assert.match(edit, /NON signalée comme animée/);
});

test("« fichier » : type reconnu différent de image/gif", async () => {
  readBackRoutes({ ...ATT, content_type: "image/png", flags: 0 });
  const { edit } = await publish("panel-faq");
  assert.match(edit, /« image\/png » au lieu de image\/gif/);
});

test("« fichier » : pièce jointe absente du message relu", async () => {
  readBackRoutes(null);
  const { edit } = await publish("panel-faq");
  assert.match(edit, /n'apparaît pas dans le message relu/);
});

// Permission « Joindre des fichiers »
test("« fichier » : permission manquante dans le salon de la commande → message clair, rien n'est envoyé", async () => {
  await send({ type: 2, member: admin, channel_id: "1", app_permissions: String(BASE_PERMS & ~ATTACH), data: { name: "panel-faq" } });
  assert.match(JSON.parse(originalEdit().body).content, /« Joindre des fichiers » dans <#1>/);
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.endsWith("/messages")));
  assert.deepEqual(assetCalls, []);
});

test("« fichier » : permission présente dans le salon de la commande → publié", async () => {
  await send({ type: 2, member: admin, channel_id: "1", app_permissions: String(BASE_PERMS), data: { name: "panel-faq" } });
  assert.ok(calls.some((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")));
  assert.ok(!calls.some((c) => /\/guilds\/\d+\/roles$/.test(c.url))); // pas de calcul inutile
});

test("« fichier » : permission calculée pour un autre salon — refusée par une règle du salon", async () => {
  botSetup.overwrites = [{ id: APP, type: 1, allow: "0", deny: String(ATTACH) }];
  const { body, edit } = await publish("panel-faq");
  assert.equal(body, undefined);
  assert.match(edit, /« Joindre des fichiers » dans <#999000000000000000>/);
});

test("« fichier » : permission calculée — refusée à @everyone mais rendue par le rôle du bot dans le salon", async () => {
  botSetup.everyone = BASE_PERMS & ~ATTACH;
  botSetup.botRole = ATTACH;
  const { body } = await publish("panel-faq");
  assert.ok(body);
});

test("« fichier » : permission calculée — le rôle du bot n'a pas la permission", async () => {
  botSetup.everyone = BASE_PERMS & ~ATTACH;
  const { body, edit } = await publish("panel-faq");
  assert.equal(body, undefined);
  assert.match(edit, /Joindre des fichiers/);
});

test("« fichier » : un administrateur n'est pas bloqué par les règles de salon", async () => {
  botSetup.everyone = 1n << 3n;
  botSetup.overwrites = [{ id: GUILD, type: 0, allow: "0", deny: String(ATTACH) }];
  const { body } = await publish("panel-faq");
  assert.ok(body);
});

test("« fichier » : Discord refuse l'envoi avec fichier (403) → message clair", async () => {
  route("POST", /999000000000000000\/messages$/, () => jsonRes({ code: 50013, message: "Missing Permissions" }, 403));
  const { edit } = await publish("panel-faq");
  assert.match(edit, /refusé l'envoi du message avec la bannière jointe/);
});

test("« fichier » : binding ASSETS absent → message clair", async () => {
  assets.none = true;
  const { body, edit } = await publish("panel-faq");
  assert.equal(body, undefined);
  assert.match(edit, /binding ASSETS absent/);
});

test("« fichier » : image absente de public/ → message clair avec le nom du fichier", async () => {
  assets.missing.add("/banniere-faq-haut.gif");
  const { body, edit } = await publish("panel-faq");
  assert.equal(body, undefined);
  assert.match(edit, /Image introuvable dans public\/ : banniere-faq-haut\.gif/);
});

test("« fichier » : image plus lourde que la limite d'envoi du serveur → message clair", async () => {
  await send({ type: 2, member: admin, channel_id: "1", attachment_size_limit: 4, app_permissions: String(BASE_PERMS), data: { name: "panel-faq" } });
  assert.match(JSON.parse(originalEdit().body).content, /plus que la limite d'envoi de Discord/);
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.endsWith("/messages")));
});

test("les autres modes restent disponibles et n'utilisent pas ASSETS", async () => {
  for (const mode of ["haut_encadre", "haut", "encadre"]) {
    await withPosition(mode, async () => {
      const { body } = await publish("panel-faq");
      assert.ok(body, mode);
      assert.deepEqual(assetCalls, [], mode);
      assert.equal(body.attachments, undefined, mode);
    });
  }
});

// ── Ligne invisible (largeur_invisible) : désactivée par défaut (0) ─────────
const lines = (text) => text.split("\n");
const withPadding = async (n, fn) => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = config.largeur_invisible;
  config.largeur_invisible = n;
  try {
    return await fn();
  } finally {
    config.largeur_invisible = old;
  }
};

test("largeur_invisible vaut 0 par défaut, images_version à 4", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  assert.equal(config.largeur_invisible, 0);
  assert.equal(config.images_version, "4");
});

test("par défaut, aucun caractère invisible U+2800 dans aucun panneau ni dans /annonce", () =>
  withQuestionsChannel(async () => {
    for (const mode of ["fichier", "haut_encadre", "haut", "encadre"]) {
      await withPosition(mode, async () => {
        for (const cmd of Object.keys(PANEL_NAMES)) {
          const { body } = await publish(cmd);
          assert.ok(!JSON.stringify(body).includes("\u2800"), `${cmd} (${mode})`);
        }
      });
    }
    const modal = await send({ type: 2, member: admin, channel_id: "1", data: { name: "annonce" } });
    calls = [];
    await submitAnnonce(modal.data.data.custom_id, "T", "Texte court");
    const body = parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/1/messages")).body);
    assert.equal(body.embeds[0].description, "Texte court");
  }));

test("la description se termine par le dernier texte (pas de ligne vide ajoutée)", async () => {
  const { body } = await publish("panel-faq");
  const d = body.embeds[0].description;
  assert.ok(d.endsWith("pour qu'ils regardent ta boutique directement."));
});

test("l'option reste disponible : largeur_invisible = N ajoute une dernière ligne de N caractères U+2800", () =>
  withPadding(38, async () => {
    const { body } = await publish("panel-faq");
    const l = lines(body.embeds[0].description);
    assert.equal(l.at(-1), PAD(38));
    assert.notEqual(l.at(-2).trim(), "");
    // pas sur le 2e encadré de /panel-formation
    await withVideoMode("image", async () => {
      const { body: f } = await publish("panel-formation");
      assert.equal(f.embeds[1].description, undefined);
    });
  }));

test("largeur_invisible : valeur invalide ou 0 → rien n'est ajouté ; plafond à 200", async () => {
  await withPadding("n'importe quoi", async () => assert.ok(!(await publish("panel-faq")).body.embeds[0].description.includes("\u2800")));
  await withPadding(0, async () => assert.ok(!(await publish("panel-faq")).body.embeds[0].description.includes("\u2800")));
  await withPadding(5000, async () => assert.equal(lines((await publish("panel-faq")).body.embeds[0].description).at(-1), PAD(200)));
});

// ── Pied de page de /panel-formation ─────────────────────────────────────────
test("pied de page « NOVA CLUB | E-commerce » sur tous les panneaux de texte, sauf Nova Autopilot", () =>
  withQuestionsChannel(async () => {
    for (const cmd of Object.keys(PANEL_NAMES)) {
      const { body } = await publish(cmd);
      const e = body.embeds.find((x) => x.footer || x.title);
      assert.equal(e.footer?.text, cmd === "panel-autopilot" ? undefined : "NOVA CLUB | E-commerce", cmd);
    }
  }));

test("pied de page : le logo vient de la photo de profil du bot (une seule requête /users/@me)", async () => {
  await publish("panel-formation");
  assert.equal(calls.filter((c) => c.method === "GET" && c.url.endsWith("/users/@me")).length, 1);
  assert.ok(!JSON.stringify(parseBody(calls.find((c) => c.method === "POST" && c.url.endsWith("/channels/999000000000000000/messages")).body)).includes("_footerIcon"));
});

test("pied de page : footer_icon_url (logo dans public/) remplace la photo de profil", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  config.formation.footer_icon_url = "https://nova-club-bot.novaclub.workers.dev/logo-nova-club.png";
  try {
    const { body } = await publish("panel-formation");
    assert.equal(body.embeds[0].footer.icon_url, `${HOST}logo-nova-club.png?v=4`);
    assert.ok(!calls.some((c) => c.url.endsWith("/users/@me")));
  } finally {
    config.formation.footer_icon_url = "";
  }
});

test("pied de page : si Discord ne donne pas la photo de profil, le panneau est publié avec le texte seul", async () => {
  route("GET", /\/users\/@me$/, () => jsonRes({ message: "401: Unauthorized", code: 0 }, 401));
  const { body } = await publish("panel-formation");
  assert.deepEqual(body.embeds[0].footer, { text: "NOVA CLUB | E-commerce" });
});

test("pied de page : footer_text vide → aucun pied de page", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  config.formation.footer_text = "";
  try {
    const { body } = await publish("panel-formation");
    assert.equal(body.embeds[0].footer, undefined);
    assert.ok(!calls.some((c) => c.url.endsWith("/users/@me")));
  } finally {
    config.formation.footer_text = "NOVA CLUB | E-commerce";
  }
});

test("pied de page : présent aussi avec video_mode « image »", () =>
  withVideoMode("image", async () => {
    const { body } = await publish("panel-formation");
    assert.equal(body.embeds[0].footer.text, "NOVA CLUB | E-commerce");
    assert.match(body.embeds[0].footer.icon_url, /avatars\/400000000000000004\/abc123/);
  }));

// ── Conversion des bannières (npm run banniere) : fond plein ou WebP animé ──
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let sharp;
try {
  sharp = (await import("sharp")).default;
} catch {
  sharp = null; // npm install pas encore lancé : ces tests sont ignorés
}
const skipSharp = sharp ? false : "sharp non installé : lance npm install";
const SCRIPT = fileURLToPath(new URL("../scripts/convertir-banniere.js", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/banniere-transparente.gif", import.meta.url));

async function alphaRange(file) {
  const { data } = await sharp(file, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let min = 255;
  for (let i = 3; i < data.length; i += 4) if (data[i] < min) min = data[i];
  return min;
}

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "nova-ban-"));
  copyFileSync(FIXTURE, join(dir, "banniere-formation-haut.gif"));
  const config = join(dir, "config.json");
  writeFileSync(config, JSON.stringify({ formation: { banner_haut_url: "https://x.example/banniere-formation-haut.gif" }, autre: { banner_haut_url: "https://x.example/banniere-faq-haut.gif" } }, null, 2) + "\n");
  const run = (...args) => execFileSync(process.execPath, [SCRIPT, join(dir, "banniere-formation-haut.gif"), ...args], { env: { ...process.env, NOVA_CONFIG: config }, encoding: "utf8" });
  return { dir, config, run };
}

test("npm run banniere : l'original est transparent, la version « fond » est entièrement opaque et garde les images", { skip: skipSharp }, async () => {
  const { dir, run } = sandbox();
  assert.equal(await alphaRange(join(dir, "banniere-formation-haut.gif")), 0); // l'original a des marges transparentes
  const out = run("--fond=#1a1a1e");
  assert.match(out, /Fond plein #1a1a1e/);
  const file = join(dir, "banniere-formation-haut-fond.gif");
  assert.equal(await alphaRange(file), 255); // plus aucun pixel transparent
  const before = await sharp(join(dir, "banniere-formation-haut.gif"), { animated: true }).metadata();
  const after = await sharp(file, { animated: true }).metadata();
  assert.equal(after.pages, before.pages);
  assert.equal(after.width, before.width);
  assert.equal(after.pageHeight, before.pageHeight);
  assert.deepEqual(after.delay, before.delay); // même vitesse d'animation
  assert.equal(readFileSync(join(dir, "banniere-formation-haut.gif")).length > 0, true); // original conservé
});

test("npm run banniere --webp : WebP animé avec transparence progressive", { skip: skipSharp }, async () => {
  const { dir, run } = sandbox();
  run("--webp");
  const file = join(dir, "banniere-formation-haut.webp");
  const meta = await sharp(file, { animated: true }).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.pages, 20);
  assert.equal(await alphaRange(file), 0); // la transparence est conservée
});

test("npm run banniere : couleur invalide ou fichier absent → message clair", { skip: skipSharp }, () => {
  const { run } = sandbox();
  assert.throws(() => run("--fond=rouge"), (e) => /Couleur invalide/.test(String(e.stderr)));
  assert.throws(() => execFileSync(process.execPath, [SCRIPT], { encoding: "utf8", stdio: "pipe" }), (e) => /Indique le fichier/.test(String(e.stderr)));
});

test("npm run banniere --appliquer puis --retablir : config.json suit, seulement pour le fichier converti", { skip: skipSharp }, () => {
  const { config, run } = sandbox();
  run("--fond=#1a1a1e", "--appliquer");
  let c = JSON.parse(readFileSync(config, "utf8"));
  assert.equal(c.formation.banner_haut_url, "https://x.example/banniere-formation-haut-fond.gif");
  assert.equal(c.autre.banner_haut_url, "https://x.example/banniere-faq-haut.gif"); // les autres panneaux ne bougent pas
  run("--retablir");
  c = JSON.parse(readFileSync(config, "utf8"));
  assert.equal(c.formation.banner_haut_url, "https://x.example/banniere-formation-haut.gif");
});

test("la bannière convertie (.gif fond plein ou .webp) est jointe comme avant, avec la confirmation « animée »", async () => {
  const config = (await import("../config.json", { with: { type: "json" } })).default;
  const old = config.formation.banner_haut_url;
  try {
    for (const [file, type, name] of [["banniere-formation-haut-fond.gif", "image/gif", "banniere.gif"], ["banniere-formation-haut.webp", "image/webp", "banniere.webp"]]) {
      config.formation.banner_haut_url = `https://nova-club-bot.novaclub.workers.dev/${file}`;
      route("POST", /999000000000000000\/messages$/, (call) => {
        const p = parseBody(call.body);
        return jsonRes({ id: "1", attachments: p.attachments ? [{ filename: name, content_type: type, flags: 1 << 5, size: 1000 }] : [] });
      });
      route("GET", /999000000000000000\/messages\/1$/, () => jsonRes({ id: "1", attachments: [{ filename: name, content_type: type, flags: 1 << 5, size: 1000 }] }));
      const { posts, edit } = await publish("panel-formation");
      assert.equal(posts[0].__file.type, type);
      assert.equal(posts[0].__file.name, name);
      assert.equal(assetCalls[0], `/${file}`);
      assert.match(edit, new RegExp(`${name.replace(".", "\\.")} : pièce jointe reconnue par Discord \\(${type.replace("/", "\\/")}, animée`));
      routes.length = 0;
    }
  } finally {
    config.formation.banner_haut_url = old;
  }
});

// ── Contour orange autour des parties qui dépassent du cadre (--contour) ─────
async function rawFrames(file) {
  const meta = await sharp(file, { animated: true }).metadata();
  const { data, info } = await sharp(file, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, W: info.width, PH: meta.pageHeight, pages: meta.pages, delay: meta.delay };
}
const isOrange = (d, o) => d[o + 3] === 255 && d[o] > 200 && d[o + 1] > 70 && d[o + 1] < 150 && d[o + 2] < 70;

test("npm run banniere --contour : trait orange sur les parties qui dépassent, cadre et animation intacts", { skip: skipSharp }, async () => {
  const { dir, run } = sandbox();
  const out = run("--contour");
  assert.match(out, /Cadre détecté/);
  const orig = await rawFrames(join(dir, "banniere-formation-haut.gif"));
  const res = await rawFrames(join(dir, "banniere-formation-haut-contour.gif"));
  assert.equal(res.pages, orig.pages); // mêmes images, même taille, même vitesse
  assert.equal(res.W, orig.W);
  assert.equal(res.PH, orig.PH);
  assert.deepEqual(res.delay, orig.delay);
  // L'arc blanc dépasse à gauche du cadre (x < 24) : avant, aucun pixel orange là ; après, un trait orange l'entoure.
  const countOutside = (r) => {
    let n = 0;
    for (let y = 0; y < r.PH; y++) for (let x = 0; x < 22; x++) if (isOrange(r.data, (y * r.W + x) * 4)) n++;
    return n;
  };
  assert.equal(countOutside(orig), 0);
  assert.ok(countOutside(res) > 20, "un trait orange doit entourer l'arc à l'extérieur du cadre");
  // La tuile blanche dépasse au-dessus du cadre (y < 34) : même chose.
  const countAbove = (r) => {
    let n = 0;
    for (let y = 0; y < 33; y++) for (let x = r.W - 100; x < r.W - 60; x++) if (isOrange(r.data, (y * r.W + x) * 4)) n++;
    return n;
  };
  assert.equal(countAbove(orig), 0);
  assert.ok(countAbove(res) > 10, "un trait orange doit entourer la tuile au-dessus du cadre");
  // Le fond reste transparent (les coins hors cadre et les marges ne sont pas remplis).
  let transparent = 0;
  for (let i = 3; i < res.data.length; i += 4) if (res.data[i] === 0) transparent++;
  assert.ok(transparent > res.W * res.PH * res.pages * 0.1);
  // L'intérieur du cadre n'est pas touché : un point sombre au centre reste sombre et opaque.
  const o = (100 * res.W + 300) * 4;
  assert.equal(res.data[o + 3], 255);
  assert.ok(res.data[o] < 40 && res.data[o + 1] < 40);
});

test("npm run banniere --contour : cadre introuvable → message clair ; --cadre le règle à la main", { skip: skipSharp }, async () => {
  const { dir, run } = sandbox();
  assert.throws(() => run("--contour", "--trait=#0000ff"), (e) => /Cadre orange introuvable/.test(String(e.stderr)));
  const out = run("--contour", "--cadre=24,34,496,142,22");
  assert.match(out, /x 24→496, y 34→142, coins 22/);
  assert.ok(readFileSync(join(dir, "banniere-formation-haut-contour.gif")).length > 0);
});

test("npm run banniere --appliquer : remplace aussi une variante déjà appliquée (-fond → -contour)", { skip: skipSharp }, () => {
  const { config, run } = sandbox();
  run("--fond=#1a1a1e", "--appliquer");
  assert.match(readFileSync(config, "utf8"), /banniere-formation-haut-fond\.gif/);
  run("--contour", "--appliquer"); // une seule commande suffit, sans --retablir avant
  assert.equal(JSON.parse(readFileSync(config, "utf8")).formation.banner_haut_url, "https://x.example/banniere-formation-haut-contour.gif");
  run("--retablir");
  assert.equal(JSON.parse(readFileSync(config, "utf8")).formation.banner_haut_url, "https://x.example/banniere-formation-haut.gif");
});

// ── Messages de texte brut : raccourcis, dashboard, FAQ Nova Autopilot ──────
import { splitForEmbeds, splitText } from "../src/texte.js";
import { COMMANDS } from "../src/commands.js";

const posted = () => calls.filter((c) => c.method === "POST" && c.url.endsWith("/channels/999000000000000000/messages")).map((c) => JSON.parse(c.body));
const FOOTER = { text: "NOVA CLUB | E-commerce", icon_url: "https://cdn.discordapp.com/avatars/400000000000000004/abc123.png?size=64" };
const textOf = (key) => (Array.isArray(cfg[key].text) ? cfg[key].text.join("\n") : cfg[key].text);

test("découpe : chaque morceau ≤ 2000 caractères, texte d'origine retrouvé en recollant avec une ligne vide", () => {
  for (const key of ["liens_utiles", "dashboard", "faq_autopilot"]) {
    const text = textOf(key);
    const chunks = splitText(text);
    assert.ok(chunks.every((c) => c.length <= 2000), key);
    assert.equal(chunks.join("\n\n"), text, key); // aucune reformulation, aucun caractère perdu
  }
});

test("découpe : un titre ou un séparateur n'est jamais seul à la fin d'un morceau", () => {
  const chunks = splitText(textOf("liens_utiles"));
  for (const c of chunks) {
    const last = c.split("\n\n").at(-1);
    assert.ok(!(/^#{1,3} /.test(last) && !last.includes("\n")), `titre isolé : ${last}`);
    assert.ok(!/^═+$/.test(last), "séparateur isolé");
  }
});

test("découpe : un paragraphe trop long est coupé à une fin de ligne", () => {
  const long = Array.from({ length: 120 }, (_, i) => `ligne ${i} ${"x".repeat(30)}`).join("\n");
  const chunks = splitText(long);
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 2000));
  assert.equal(chunks.join("\n"), long);
});

test("découpe pour encadrés : coupe aux séparateurs ═══, ≤ 4000 caractères, texte d'origine retrouvé", () => {
  const text = textOf("liens_utiles");
  const chunks = splitForEmbeds(text);
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((c) => c.length <= 4000));
  assert.equal(chunks.join("\n\n"), text);
  assert.ok(chunks[0].includes("## 🅴 PARTIE EBAY") && !chunks[0].includes("PARTIE ETSY")); // eBay d'un côté, Etsy de l'autre
  assert.ok(chunks[1].startsWith("═") && chunks[1].includes("## 🅴 PARTIE ETSY"));
  assert.equal(splitForEmbeds("court texte").join(""), "court texte");
});

test("/panel-liens : un message à 2 encadrés (eBay puis Etsy), couleur du serveur, pied de page sur le dernier", async () => {
  await publish("panel-liens");
  const posts = posted();
  assert.equal(posts.length, 1); // un seul message
  const { embeds } = posts[0];
  assert.equal(embeds.length, 2);
  assert.ok(embeds.every((e) => e.color === ORANGE && e.description.length <= 4096));
  assert.equal(embeds[0].title, "🔗 LES RACCOURCIS ESSENTIELS POUR GÉRER VOTRE ACTIVITÉ EBAY & ETSY");
  assert.equal(embeds[1].title, undefined);
  assert.equal(embeds[0].footer, undefined);
  assert.deepEqual(embeds[1].footer, FOOTER); // « NOVA CLUB | E-commerce » avec le logo, tout en bas
  assert.equal(embeds.map((e) => e.description).join("\n\n"), textOf("liens_utiles")); // texte à l'identique
  const all = embeds.map((e) => e.description).join("\n");
  for (const url of ["https://www.ebay.fr/sh/ovw", "https://ebay.fr/sh/str/edit", "https://www.etsy.com/your/shops/me/finances/payment-account", "https://help.etsy.com/hc/requests/new"]) assert.ok(all.includes(url), url);
  assert.ok(all.includes("## 🅴 PARTIE EBAY") && all.includes("### 📊 1. PILOTAGE DE VOTRE ACTIVITÉ"));
  assert.ok(embeds[1].description.endsWith("simplifier la gestion quotidienne de vos boutiques eBay et Etsy !**"));
  assert.equal(posts[0].content, undefined);
  assert.deepEqual(assetCalls, []); // pas de bannière
  assert.match(JSON.parse(originalEdit().body).content, /publiés dans <#999000000000000000>/);
});

test("/panel-dashboard : encadré avec titre, texte, pied de page et bouton lien sous le message", async () => {
  await publish("panel-dashboard");
  const [post] = posted();
  assert.equal(post.embeds.length, 1);
  const e = post.embeds[0];
  assert.equal(e.title, "🎓 Accède à ta formation eBay & Etsy en 2 clics");
  assert.equal(e.color, ORANGE);
  assert.ok(e.description.startsWith("Toute ta formation Nova Club est sur ton **dashboard personnel** :"));
  assert.ok(e.description.includes("✅ Les **37 vidéos** de la formation Dropshipping eBay & Etsy"));
  assert.ok(e.description.includes("2. Clique sur **\"Se connecter avec Discord\"**"));
  assert.ok(e.description.endsWith("aucune manipulation technique requise."));
  assert.deepEqual(e.footer, FOOTER);
  const [btn] = post.components[0].components;
  assert.equal(btn.style, 5); // bouton Link
  assert.equal(btn.label, "🚀 Accéder à mon dashboard");
  assert.equal(btn.url, "https://novaclub.eu/dashboard.html");
});

test("/panel-faq-autopilot : un encadré avec les 9 questions, 👉 à la place des :point_right:, pied de page", async () => {
  await publish("panel-faq-autopilot");
  const [post] = posted();
  assert.equal(post.embeds.length, 1);
  const e = post.embeds[0];
  assert.equal(e.title, "🔔 Questions fréquentes sur Nova Autopilot — eBay & Etsy 🔔");
  assert.equal(e.color, ORANGE);
  assert.ok(!e.description.includes(":point_right:"));
  assert.equal(e.description.match(/👉/g).length, 12); // 12 « :point_right: » dans le texte d'origine
  assert.equal(e.description.match(/^\*\*[^*\n]+\*\*$/gm).length, 9); // 9 questions
  assert.ok(e.description.includes("https://www.etsy.com/seller-handbook/article/889180081087"));
  assert.ok(e.description.includes('Erreur "Partenaire de production requis" (Etsy)'));
  assert.ok(e.description.length <= 4096);
  assert.deepEqual(e.footer, FOOTER);
});

test("le pied de page des trois messages longs : une requête /users/@me, icône sur l'encadré qui le porte", async () => {
  for (const cmd of ["panel-liens", "panel-dashboard", "panel-faq-autopilot"]) {
    await publish(cmd);
    assert.equal(calls.filter((c) => c.url.endsWith("/users/@me")).length, 1, cmd);
    const footers = posted()[0].embeds.map((e) => e.footer).filter(Boolean);
    assert.equal(footers.length, 1, cmd);
    assert.match(footers[0].icon_url, /avatars\/400000000000000004\/abc123/);
  }
});

test("les trois commandes de texte sont réservées aux administrateurs", async () => {
  for (const name of ["panel-liens", "panel-dashboard", "panel-faq-autopilot"]) {
    calls = [];
    const r = await send({ type: 2, member, channel_id: "1", data: { name } });
    assert.match(r.data.data.content, /administrateurs/, name);
    assert.equal(calls.length, 0, name);
  }
});

test("les 11 commandes sont enregistrées, avec des descriptions de 100 caractères maximum", () => {
  const names = COMMANDS.map((c) => c.name);
  for (const n of ["panel-liens", "panel-dashboard", "panel-faq-autopilot", "annonce"]) assert.ok(names.includes(n), n);
  assert.equal(names.length, 11);
  assert.ok(COMMANDS.every((c) => c.description.length <= 100 && /^[a-z0-9-]+$/.test(c.name)));
});

// ── npm run jeton : met à jour le jeton partout, après vérification par Discord ─
import http from "node:http";
import { spawn } from "node:child_process";

// Jeton FACTICE, assemblé à l'exécution : écrit d'un seul bloc, GitHub le prendrait pour un vrai jeton Discord.
const JETON = ["x".repeat(24), "y".repeat(6), "z".repeat(38)].join(".");
const INSTALLER = fileURLToPath(new URL("../scripts/installer-jeton.js", import.meta.url));

async function withFakeDiscord(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

function runInstaller(api, envFile, input) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [INSTALLER, "--local-seulement"], { env: { ...process.env, NOVA_DISCORD_API: api, NOVA_ENV_FILE: envFile } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end(input);
  });
}

const envDir = () => mkdtempSync(join(tmpdir(), "nova-env-"));

test("npm run jeton : jeton valide → .env mis à jour, autres lignes intactes, jamais affiché", async () => {
  const file = join(envDir(), ".env");
  writeFileSync(file, "DISCORD_APPLICATION_ID=111\r\nDISCORD_TOKEN=ancien.jeton.perime\r\nDISCORD_GUILD_ID=222\r\n");
  let auth;
  await withFakeDiscord((req, res) => {
    auth = req.headers.authorization;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "1", username: "NOVA CLUB" }));
  }, async (api) => {
    const { code, out } = await runInstaller(api, file, ` "${JETON}" \n`); // guillemets et espaces tolérés
    assert.equal(code, 0);
    assert.equal(auth, `Bot ${JETON}`); // c'est bien Discord qui a validé le jeton
    assert.match(out, /Jeton valide : bot « NOVA CLUB »/);
    assert.ok(!out.includes(JETON), "le jeton ne doit jamais être affiché");
  });
  const after = readFileSync(file, "utf8");
  assert.equal(after, `DISCORD_APPLICATION_ID=111\r\nDISCORD_TOKEN=${JETON}\r\nDISCORD_GUILD_ID=222\r\n`); // fins de ligne conservées
  assert.ok(!after.startsWith("﻿")); // pas de BOM
});

test("npm run jeton : jeton refusé par Discord (401) → rien n'est modifié, message clair", async () => {
  const file = join(envDir(), ".env");
  const original = "DISCORD_TOKEN=ancien.jeton.perime\nDISCORD_GUILD_ID=222\n";
  writeFileSync(file, original);
  await withFakeDiscord((req, res) => { res.statusCode = 401; res.end("{}"); }, async (api) => {
    const { code, out } = await runInstaller(api, file, `${JETON}\n`);
    assert.equal(code, 1);
    assert.match(out, /Discord refuse ce jeton/);
    assert.match(out, /Reset Token/);
    assert.match(out, /Rien n'a été modifié/);
    assert.ok(!out.includes(JETON));
  });
  assert.equal(readFileSync(file, "utf8"), original);
});

test("npm run jeton : texte qui n'est pas un jeton → refusé sans appeler Discord", async () => {
  const file = join(envDir(), ".env");
  writeFileSync(file, "DISCORD_TOKEN=x\n");
  let called = false;
  await withFakeDiscord((req, res) => { called = true; res.end("{}"); }, async (api) => {
    for (const bad of ["", "pas un jeton", "abc.def"]) {
      const { code, out } = await runInstaller(api, file, `${bad}\n`);
      assert.equal(code, 1, bad);
      assert.match(out, /Aucun jeton reçu|n'est pas un jeton/, bad);
    }
  });
  assert.equal(called, false);
  assert.equal(readFileSync(file, "utf8"), "DISCORD_TOKEN=x\n");
});

test("npm run jeton : .env sans ligne DISCORD_TOKEN → la ligne est ajoutée", async () => {
  const file = join(envDir(), ".env");
  writeFileSync(file, "DISCORD_GUILD_ID=222\n");
  await withFakeDiscord((req, res) => res.end(JSON.stringify({ username: "NOVA" })), async (api) => {
    assert.equal((await runInstaller(api, file, `${JETON}\n`)).code, 0);
  });
  assert.equal(readFileSync(file, "utf8"), `DISCORD_GUILD_ID=222\nDISCORD_TOKEN=${JETON}\n`);
});

test("npm run jeton : Discord injoignable → message clair, .env intact", async () => {
  const file = join(envDir(), ".env");
  writeFileSync(file, "DISCORD_TOKEN=garde\n");
  const { code, out } = await runInstaller("http://127.0.0.1:1", file, `${JETON}\n`);
  assert.equal(code, 1);
  assert.match(out, /Impossible de joindre Discord/);
  assert.equal(readFileSync(file, "utf8"), "DISCORD_TOKEN=garde\n");
});

test("npm run jeton --presse-papiers : lit le jeton copié, sans rien coller", async () => {
  const file = join(envDir(), ".env");
  writeFileSync(file, "DISCORD_TOKEN=ancien\n");
  await withFakeDiscord((req, res) => res.end(JSON.stringify({ username: "NOVA CLUB" })), async (api) => {
    const run = (clip) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [INSTALLER, "--local-seulement", "--presse-papiers"], { env: { ...process.env, NOVA_DISCORD_API: api, NOVA_ENV_FILE: file, NOVA_CLIPBOARD_TEXT: clip } });
        let out = "";
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (out += d));
        child.on("close", (code) => resolve({ code, out }));
        child.stdin.end();
      });
    const empty = await run("");
    assert.equal(empty.code, 1);
    assert.match(empty.out, /presse-papiers est vide/);
    assert.equal(readFileSync(file, "utf8"), "DISCORD_TOKEN=ancien\n");
    const ok = await run(`${JETON}\r\n`);
    assert.equal(ok.code, 0);
    assert.ok(!ok.out.includes(JETON));
  });
  assert.equal(readFileSync(file, "utf8"), `DISCORD_TOKEN=${JETON}\n`);
});
