// Messages de texte brut longs : Discord limite un message à 2000 caractères.
// On coupe aux lignes vides (jamais au milieu d'un paragraphe) et on garde ensemble un titre (#, ##, ###) ou un
// séparateur (═══) et le paragraphe qui le suit. Recoller les morceaux avec une ligne vide redonne le texte d'origine.
export const DISCORD_MAX = 2000;

const isLead = (block) => !block.includes("\n") && (/^#{1,3} /.test(block) || /^[═─━=\-_*]{5,}$/.test(block));

export function splitText(text, max = DISCORD_MAX) {
  const blocks = String(text).replace(/\s+$/, "").split("\n\n");
  // Un titre ou un séparateur est collé au paragraphe suivant.
  const units = [];
  let carry = [];
  for (const b of blocks) {
    carry.push(b);
    if (!isLead(b)) {
      units.push(carry.join("\n\n"));
      carry = [];
    }
  }
  if (carry.length) units.push(carry.join("\n\n"));

  const chunks = [];
  let current = "";
  for (const unit of units) {
    const parts = unit.length > max ? hardSplit(unit, max) : [unit];
    for (const part of parts) {
      if (current && current.length + 2 + part.length > max) {
        chunks.push(current);
        current = part;
      } else {
        current = current ? `${current}\n\n${part}` : part;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// Cas extrême (un paragraphe de plus de `max` caractères) : coupe à la dernière fin de ligne.
function hardSplit(text, max) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest) out.push(rest);
  return out;
}
