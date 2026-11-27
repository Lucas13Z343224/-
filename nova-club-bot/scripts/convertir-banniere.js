// Convertit une bannière GIF animée pour qu'elle s'affiche proprement aussi sur fond BLANC (thème clair de Discord).
//
// Problème : un GIF ne gère la transparence qu'en « tout ou rien ». Les marges transparentes de la bannière
// laissent voir le fond de Discord, et les contours lissés pour le thème sombre laissent un liseré dentelé sur
// fond blanc ; les éléments blancs (logo, tuile eBay) se fondent dans le blanc.
//
// Deux solutions testables (le fichier d'origine n'est jamais modifié) :
//   npm run banniere -- public/banniere-formation-haut.gif              → public/banniere-formation-haut-fond.gif
//        (fond plein : la transparence est remplacée par une couleur sombre ; option --fond=#RRGGBB)
//   npm run banniere -- public/banniere-formation-haut.gif --webp       → public/banniere-formation-haut.webp
//        (WebP animé : vraie transparence progressive, contours lissés sur tous les thèmes)
//
// Options :
//   --appliquer   écrit le nouveau nom de fichier dans config.json (là où l'ancien nom est utilisé)
//   --retablir    remet le nom d'origine dans config.json (le fichier d'origine n'a jamais été touché)
// Ensuite : npx wrangler deploy, puis republie le panneau.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const CONFIG = process.env.NOVA_CONFIG ?? path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "config.json");

const DEFAULT_BG = "#1a1a1e"; // fond du thème sombre « Dark » de Discord

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const [input] = args.filter((a) => !a.startsWith("--"));

if (!input) {
  console.error("❌ Indique le fichier à convertir. Exemple : npm run banniere -- public/banniere-formation-haut.gif");
  process.exit(1);
}

const bg = String(flags.fond ?? DEFAULT_BG);
if (!/^#[0-9a-f]{6}$/i.test(bg)) {
  console.error(`❌ Couleur invalide « ${bg} » : écris-la comme #1a1a1e (6 caractères après le #).`);
  process.exit(1);
}

const { dir, name } = path.parse(input);
const image = () => sharp(input, { animated: true, limitInputPixels: false });

const webp = "webp" in flags;
const output = path.join(dir, webp ? `${name}.webp` : `${name}-fond.gif`);

// Remplace, dans config.json, le nom d'un fichier par un autre (clés banner_haut_url uniquement).
function swapInConfig(from, to) {
  const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  let changed = 0;
  const walk = (node) => {
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object") walk(value);
      else if (key === "banner_haut_url" && typeof value === "string" && value.endsWith(`/${from}`)) {
        node[key] = value.slice(0, -from.length) + to;
        changed++;
      }
    }
  };
  walk(config);
  if (changed) fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + "\n");
  return changed;
}

if ("retablir" in flags) {
  const n = swapInConfig(path.basename(output), path.basename(input));
  console.log(n ? `✅ config.json : ${path.basename(input)} remis (${n} endroit(s)). Lance npx wrangler deploy puis republie le panneau.` : "ℹ️ Rien à rétablir : config.json n'utilise pas ce fichier converti.");
  process.exit(0);
}

let meta;
try {
  meta = await image().metadata();
} catch (err) {
  console.error(`❌ Impossible de lire « ${input} » : ${err.message}`);
  process.exit(1);
}
const frames = meta.pages ?? 1;
if (frames < 2) console.warn("⚠️ Ce fichier n'a qu'une seule image : il ne sera pas animé.");

if (webp) {
  // Qualité haute : le WebP garde la transparence progressive (canal alpha 8 bits).
  await image().webp({ quality: 90, alphaQuality: 100, effort: 5, loop: meta.loop ?? 0 }).toFile(output);
} else {
  // flatten : remplace la transparence par la couleur de fond, image par image.
  await image().flatten({ background: bg }).gif({ effort: 7, loop: meta.loop ?? 0 }).toFile(output);
}

const out = await sharp(output, { animated: true }).metadata();
const { size } = fs.statSync(output);
console.log(`✅ ${output}`);
console.log(`   ${out.width}×${out.pageHeight ?? out.height}, ${out.pages ?? 1} images (origine : ${frames}), ${(size / 1024 / 1024).toFixed(2)} Mo`);
console.log(webp ? "   Format WebP animé avec transparence." : `   Fond plein ${bg} (plus aucune transparence).`);
if ("appliquer" in flags) {
  const n = swapInConfig(path.basename(input), path.basename(output));
  console.log(n ? `✅ config.json mis à jour (${n} endroit(s)) : ${path.basename(output)} sera utilisé.` : "⚠️ config.json n'utilise pas ce fichier : rien n'a été changé.");
  console.log("\nÉtape suivante : npx wrangler deploy, puis relance /panel-formation.");
  console.log("Pour revenir en arrière : même commande avec --retablir à la place de --appliquer.");
} else {
  console.log("\nPour l'utiliser : relance la commande avec --appliquer (met à jour config.json), puis npx wrangler deploy.");
}
