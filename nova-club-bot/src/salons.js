// Salons cités dans les textes avec {salon:nom} → mention cliquable <#identifiant>.
// Dans config.json (« salons »), une valeur peut être un identifiant, ou le NOM d'un autre salon (alias).
// L'identifiant vient de config.json (« salons »), sinon le bot cherche le salon par son nom sur le serveur
// (les emojis et séparateurs devant le nom, comme « 💎｜rejoins-nous », sont ignorés). Un salon introuvable est écrit
// en texte simple (#nom) et signalé à l'administrateur.
import config from "../config.json" with { type: "json" };
import { discord } from "./discord.js";

const SNOWFLAKE = /^\d{17,20}$/;
const TAG = /\{salon:([^}]+)\}/g;
const TEXT_CHANNEL_TYPES = new Set([0, 5, 15]); // texte, annonces, forum

// « 📈｜Résultats-Élèves » → « resultats-eleves »
export const normalizeName = (name) =>
  String(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function salonNames(body) {
  const names = new Set();
  for (const e of body.embeds ?? []) for (const m of String(e.description ?? "").matchAll(TAG)) names.add(m[1].trim());
  return names;
}

// Valeur de config.salons[name] : un identifiant, ou le nom d'un autre salon (alias), ou vide (= chercher « name »).
const configured = (name) => String(config.salons?.[name] ?? "").trim();

function explicitId(name) {
  const fromConfig = configured(name);
  if (SNOWFLAKE.test(fromConfig)) return fromConfig;
  // Compatibilité : l'ancien réglage tickets.questions_channel_id désigne le salon des questions.
  if (name === "questions-aide" && SNOWFLAKE.test(String(config.tickets?.questions_channel_id ?? ""))) return config.tickets.questions_channel_id;
  return null;
}

/**
 * Remplace les {salon:nom} des descriptions de `body` par des mentions de salon.
 * Renvoie la liste des salons introuvables (écrits en texte simple).
 */
export async function resolveSalons(env, interaction, body) {
  const names = salonNames(body);
  if (!names.size) return [];

  const ids = new Map([...names].map((n) => [n, explicitId(n)]));
  let channels = [];
  if ([...ids.values()].some((id) => !id)) {
    try {
      channels = (await discord(env, "GET", `/guilds/${interaction.guild_id}/channels`)) ?? [];
    } catch (err) {
      console.error("liste des salons", err);
    }
  }
  const byName = channels.filter((c) => TEXT_CHANNEL_TYPES.has(c.type)).map((c) => ({ id: c.id, key: normalizeName(c.name) }));

  const missing = [];
  for (const [name, id] of ids) {
    if (id) continue;
    const key = normalizeName(configured(name) || name); // alias éventuel : « ouvrir-un-ticket » → « questions-aide »
    const found = byName.find((c) => c.key === key) ?? byName.find((c) => c.key.endsWith(`-${key}`));
    if (found) ids.set(name, found.id);
    else missing.push(name);
  }
  for (const e of body.embeds ?? []) {
    if (!e.description) continue;
    e.description = e.description.replace(TAG, (_, raw) => {
      const id = ids.get(raw.trim());
      return id ? `<#${id}>` : `**#${raw.trim()}**`;
    });
  }
  return missing;
}
