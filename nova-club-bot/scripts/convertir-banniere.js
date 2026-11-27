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
//   npm run banniere -- public/banniere-formation-haut.gif --contour    → public/banniere-formation-haut-contour.gif
//        (CONTOUR : garde la transparence, mais dessine un trait orange, comme celui du cadre, autour des seules
//         parties qui DÉPASSENT du cadre — logo, tuiles eBay / Etsy — pour qu'elles restent visibles sur fond blanc)
//
// Options :
//   --contour     (voir ci-dessus) ; réglages : --trait=#fe701c  --epaisseur=2  --cadre=x0,y0,x1,y1,rayon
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
const contour = "contour" in flags;
const output = path.join(dir, contour ? `${name}-contour.${webp ? "webp" : "gif"}` : webp ? `${name}.webp` : `${name}-fond.gif`);

// Remplace, dans config.json, un nom de fichier (ou plusieurs) par un autre (clés banner_haut_url uniquement).
function swapInConfig(fromNames, to) {
  const froms = [fromNames].flat();
  const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  let changed = 0;
  const walk = (node) => {
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object") walk(value);
      else if (key === "banner_haut_url" && typeof value === "string") {
        const from = froms.find((f) => value.endsWith(`/${f}`));
        if (from && from !== to) {
          node[key] = value.slice(0, -from.length) + to;
          changed++;
        }
      }
    }
  };
  walk(config);
  if (changed) fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + "\n");
  return changed;
}

if ("retablir" in flags) {  // remet le fichier d'origine, quelle que soit la variante appliquée
  const n = swapInConfig([`${name}-fond.gif`, `${name}-contour.gif`, `${name}-contour.webp`, `${name}.webp`], path.basename(input));
  console.log(n ? `✅ config.json : ${path.basename(input)} remis (${n} endroit(s)). Lance npx wrangler deploy puis republie le panneau.` : "ℹ️ Rien à rétablir : config.json n'utilise pas ce fichier converti.");
  process.exit(0);
}

// ── Contour des parties qui dépassent du cadre ──────────────────────────────
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// Trouve le cadre (rectangle à coins arrondis) grâce à son trait orange : lignes longues en haut et en bas,
// colonne à droite, et rayon des coins d'après la fin du trait du bas. Le bord gauche est souvent caché par le logo.
function detectFrame(data, W, PH, pages, trait) {
  const near = (i) => data[i + 3] > 0 && Math.abs(data[i] - trait[0]) + Math.abs(data[i + 1] - trait[1]) + Math.abs(data[i + 2] - trait[2]) < 90;
  const rowMax = new Array(PH).fill(0);
  const colMax = new Array(W).fill(0);
  for (let f = 0; f < pages; f++) {
    const rows = new Array(PH).fill(0);
    const cols = new Array(W).fill(0);
    for (let y = 0; y < PH; y++) {
      for (let x = 0; x < W; x++) {
        if (near(((f * PH + y) * W + x) * 4)) {
          rows[y]++;
          cols[x]++;
        }
      }
    }
    for (let y = 0; y < PH; y++) rowMax[y] = Math.max(rowMax[y], rows[y]);
    for (let x = 0; x < W; x++) colMax[x] = Math.max(colMax[x], cols[x]);
  }
  const longRows = rowMax.map((n, y) => (n > W * 0.3 ? y : -1)).filter((y) => y >= 0);
  const longCols = colMax.map((n, x) => (n > PH * 0.25 ? x : -1)).filter((x) => x >= 0);
  if (!longRows.length || !longCols.length) return null;
  const top = longRows[0];
  const bottom = longRows[longRows.length - 1];
  const right = longCols[longCols.length - 1];
  // étendue du trait du bas (sur toutes les images) : sa fin donne le rayon des coins, son début le bord gauche
  let minX = W;
  let maxX = 0;
  for (let f = 0; f < pages; f++) {
    for (const y of [bottom, bottom - 1]) {
      for (let x = 0; x < W; x++) {
        if (near(((f * PH + y) * W + x) * 4)) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }
    }
  }
  const x1 = Math.min(W, right + 2);
  const r = Math.max(2, x1 - (maxX + 1));
  return { x0: minX - r, y0: Math.max(0, top - 1), x1, y1: Math.min(PH, bottom + 2), r };
}

// Vrai si le point (x, y) est dans le rectangle arrondi, agrandi de `grow` pixels.
function inFrame(frame, x, y, grow = 0) {
  const x0 = frame.x0 - grow, y0 = frame.y0 - grow, x1 = frame.x1 + grow, y1 = frame.y1 + grow, r = frame.r + grow;
  const cx = x + 0.5, cy = y + 0.5;
  if (cx < x0 || cx > x1 || cy < y0 || cy > y1) return false;
  const dx = cx < x0 + r ? x0 + r - cx : cx > x1 - r ? cx - (x1 - r) : 0;
  const dy = cy < y0 + r ? y0 + r - cy : cy > y1 - r ? cy - (y1 - r) : 0;
  return dx * dx + dy * dy <= r * r;
}

// Dessine, sur chaque image, un trait autour des pixels opaques situés HORS du cadre. Ne touche pas l'intérieur du cadre.
function addContour(data, W, PH, pages, frame, trait, thickness) {
  const inner = new Uint8Array(W * PH); // dans le cadre
  const grown = new Uint8Array(W * PH); // dans le cadre + 1 px (le trait du cadre lui-même n'est pas « dépassant »)
  for (let y = 0; y < PH; y++) {
    for (let x = 0; x < W; x++) {
      inner[y * W + x] = inFrame(frame, x, y) ? 1 : 0;
      grown[y * W + x] = inFrame(frame, x, y, 1.5) ? 1 : 0;
    }
  }
  const offsets = [];
  const reach = Math.ceil(thickness);
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (dx * dx + dy * dy <= thickness * thickness + 0.25) offsets.push([dx, dy]);
  let drawn = 0;
  for (let f = 0; f < pages; f++) {
    const base = f * PH * W * 4;
    const stamps = [];
    for (let y = 0; y < PH; y++) {
      for (let x = 0; x < W; x++) {
        if (grown[y * W + x] || data[base + (y * W + x) * 4 + 3] === 0) continue;
        for (const [dx, dy] of offsets) {
          const px = x + dx, py = y + dy;
          if (px < 0 || py < 0 || px >= W || py >= PH || inner[py * W + px]) continue;
          if (data[base + (py * W + px) * 4 + 3] === 0) stamps.push(py * W + px);
        }
      }
    }
    for (const idx of stamps) {
      const o = base + idx * 4;
      data[o] = trait[0];
      data[o + 1] = trait[1];
      data[o + 2] = trait[2];
      data[o + 3] = 255;
      drawn++;
    }
  }
  return drawn;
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

if (contour) {
  const trait = hex(String(flags.trait ?? "#fe701c"));
  const thickness = Number(flags.epaisseur ?? 2);
  const { data, info } = await image().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const PH = meta.pageHeight ?? meta.height;
  let frame = null;
  if (flags.cadre) {
    const [x0, y0, x1, y1, r] = String(flags.cadre).split(",").map(Number);
    frame = { x0, y0, x1, y1, r };
  } else {
    frame = detectFrame(data, info.width, PH, frames, trait);
  }
  if (!frame || Object.values(frame).some((v) => !Number.isFinite(v))) {
    console.error("❌ Cadre orange introuvable. Indique-le toi-même : --cadre=x0,y0,x1,y1,rayon (en pixels de l'image).");
    process.exit(1);
  }
  const drawn = addContour(data, info.width, PH, frames, frame, trait, thickness);
  console.log(`   Cadre détecté : x ${frame.x0}→${frame.x1}, y ${frame.y0}→${frame.y1}, coins ${frame.r} px ; ${drawn} pixels de contour dessinés.`);
  const rebuilt = sharp(data, { raw: { width: info.width, height: PH * frames, channels: 4, pageHeight: PH } });
  const delay = meta.delay;
  if (webp) await rebuilt.webp({ quality: 92, alphaQuality: 100, effort: 5, loop: meta.loop ?? 0, delay }).toFile(output);
  else await rebuilt.gif({ effort: 7, loop: meta.loop ?? 0, delay }).toFile(output);
} else if (webp) {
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
console.log(contour ? "   Fond transparent conservé, contour orange autour des parties qui dépassent." : webp ? "   Format WebP animé avec transparence." : `   Fond plein ${bg} (plus aucune transparence).`);
if ("appliquer" in flags) {
  // Remplace le fichier d'origine, mais aussi une variante déjà appliquée (-fond, -contour, .webp) du même fichier.
  const variants = [path.basename(input), `${name}-fond.gif`, `${name}-contour.gif`, `${name}-contour.webp`, `${name}.webp`];
  const n = swapInConfig(variants, path.basename(output));
  console.log(n ? `✅ config.json mis à jour (${n} endroit(s)) : ${path.basename(output)} sera utilisé.` : "⚠️ config.json n'utilise pas ce fichier : rien n'a été changé.");
  console.log("\nÉtape suivante : npx wrangler deploy, puis relance /panel-formation.");
  console.log("Pour revenir en arrière : même commande avec --retablir à la place de --appliquer.");
} else {
  console.log("\nPour l'utiliser : relance la commande avec --appliquer (met à jour config.json), puis npx wrangler deploy.");
}
