// Publication d'un message dans un salon. Si le panneau a une bannière « fichier », le GIF est lu dans les
// fichiers statiques du Worker (binding ASSETS) puis envoyé comme PIÈCE JOINTE du même message
// (requête multipart/form-data : payload_json + files[0]).
// Si le panneau a une vidéo (/panel-formation), elle est envoyée dans un SECOND message juste en dessous,
// en pièce jointe .mp4 (lecteur vidéo natif de Discord) avec le bouton lien.
import config from "../config.json" with { type: "json" };
import { DiscordError, Perm, UserError, botPermissionsIn, discord, fill } from "./discord.js";

const TYPES = { ".mp4": "video/mp4", ".gif": "image/gif", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
const IS_ANIMATED_ATTACHMENT = 1 << 5;

const baseName = (url) => decodeURIComponent(new URL(url).pathname.split("/").pop());
export const formatSize = (bytes) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`;

// Lit un fichier de public/ (via ASSETS). Aucune requête réseau externe.
// `kind` choisit les messages d'erreur : "banner" (image jointe) ou "video".
async function readAsset(env, url, sizeLimit, kind = "banner") {
  const file = baseName(url);
  const e = config.errors;
  if (!env.ASSETS) throw new UserError(e.missing_assets_binding);
  const res = await env.ASSETS.fetch(new Request(`https://assets.invalid${new URL(url).pathname}`));
  if (!res.ok) throw new UserError(fill(kind === "video" ? e.video_file_missing : e.banner_file_missing, { file }));
  const ext = file.includes(".") ? file.slice(file.lastIndexOf(".")).toLowerCase() : ".gif";
  const raw = await res.blob(); // une seule copie en mémoire (les vidéos sont lourdes)
  const blob = raw.slice(0, raw.size, TYPES[ext] ?? "application/octet-stream");
  if (sizeLimit && blob.size > Number(sizeLimit)) {
    throw new UserError(
      fill(kind === "video" ? e.video_file_too_big : e.banner_file_too_big, { file, size: formatSize(blob.size), limit: formatSize(Number(sizeLimit)) }),
    );
  }
  return { blob, filename: kind === "video" ? file : `banniere${ext}` };
}

const isDenied = (err) => err instanceof DiscordError && (err.code === 50013 || err.status === 403);

// Icône du pied de page = photo de profil du bot (le logo Nova Club). Si Discord ne la donne pas, pas d'icône.
async function setFooterIcon(env, payload) {
  const footer = payload.embeds?.find((e) => e.footer && !e.footer.icon_url)?.footer;
  if (!footer) return;
  try {
    const me = await discord(env, "GET", "/users/@me");
    if (me?.id && me.avatar) footer.icon_url = `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=64`;
  } catch (err) {
    console.error("photo de profil du bot", err);
  }
}

/**
 * Publie `body` dans `channelId`. Renvoie { sent, attachment, video } :
 *  - `attachment` : nom de la bannière jointe (null s'il n'y en a pas) ;
 *  - `video` : { sent, filename } du second message (null s'il n'y a pas de vidéo).
 * Tout est vérifié et lu AVANT d'envoyer le premier message (permission, fichiers, poids).
 */
export async function publishMessage(env, interaction, channelId, body) {
  const { _bannerFile, _video, _footerIcon, ...payload } = body;
  const post = (opts) => discord(env, "POST", `/channels/${channelId}/messages`, opts);
  if (_footerIcon) await setFooterIcon(env, payload);
  if (!_bannerFile && !_video) return { sent: await post({ body: payload }), attachment: null, video: null };

  // 1. Le bot doit pouvoir joindre des fichiers dans ce salon.
  const perms = await botPermissionsIn(env, interaction, channelId);
  if (!(perms & Perm.ATTACH_FILES)) throw new UserError(fill(config.errors.missing_attach_files, { channel: `<#${channelId}>` }));

  // 2. Lecture des fichiers dans les fichiers statiques du Worker.
  const limit = interaction.attachment_size_limit;
  const banner = _bannerFile ? await readAsset(env, _bannerFile, limit) : null;
  const video = _video ? await readAsset(env, _video.url, limit, "video") : null;

  // 3. Premier message : encadré (+ bannière jointe en multipart/form-data).
  let sent;
  try {
    if (banner) {
      const form = new FormData();
      form.append("payload_json", JSON.stringify({ ...payload, attachments: [{ id: 0, filename: banner.filename }] }));
      form.append("files[0]", banner.blob, banner.filename);
      sent = await post({ form });
    } else {
      sent = await post({ body: payload });
    }
  } catch (err) {
    if (banner && isDenied(err)) throw new UserError(config.errors.publish_with_file_failed);
    throw err;
  }

  // 4. Second message : la vidéo (lecteur natif de Discord) et le bouton lien.
  let videoResult = null;
  if (video) {
    const form = new FormData();
    form.append(
      "payload_json",
      JSON.stringify({ components: _video.components, allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: video.filename }] }),
    );
    form.append("files[0]", video.blob, video.filename);
    try {
      videoResult = { sent: await post({ form }), filename: video.filename };
    } catch (err) {
      console.error("envoi de la vidéo", err);
      throw new UserError(config.errors.video_publish_failed);
    }
  }
  return { sent, attachment: banner?.filename ?? null, video: videoResult };
}

// Ligne de confirmation pour la vidéo, d'après la réponse de Discord au second message.
export function videoLine({ sent, filename }) {
  const m = config.media;
  const att = (sent?.attachments ?? []).find((a) => a.filename === filename);
  if (!att) return fill(m.video_missing, { file: filename });
  const type = att.content_type ?? "type inconnu";
  const dims = att.width && att.height ? `${att.width}×${att.height}, ` : "";
  const secs = Math.round(att.duration_secs ?? 0);
  const duree = secs ? `${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, "0")} s, ` : "";
  const vars = { file: filename, type, details: `${dims}${duree}${formatSize(att.size ?? 0)}` };
  return fill(type === "video/mp4" ? m.video_ok : m.video_wrong_type, vars);
}

// Relit le message avec l'API et dit si la pièce jointe est bien reconnue (image/gif, animée).
export async function attachmentLine(env, channelId, sent, filename) {
  const m = config.media;
  let message = sent;
  if (sent?.id) {
    try {
      message = await discord(env, "GET", `/channels/${channelId}/messages/${sent.id}`);
    } catch (err) {
      console.error("relecture du message", err);
    }
  }
  const att = (message?.attachments ?? []).find((a) => a.filename === filename);
  if (!att) return fill(m.attachment_missing, { file: filename });
  const vars = { file: filename, type: att.content_type ?? "type inconnu", size: formatSize(att.size ?? 0) };
  const ext = filename.slice(filename.lastIndexOf(".")).toLowerCase();
  if (att.content_type !== (TYPES[ext] ?? att.content_type)) return fill(m.attachment_wrong_type, vars);
  if (att.content_type !== "image/gif" && att.content_type !== "image/webp") return fill(m.image_ok, { file: filename });
  return fill(att.flags & IS_ANIMATED_ATTACHMENT ? m.attachment_animated : m.attachment_static, vars);
}
