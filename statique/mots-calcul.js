// Le calcul de « Mes mots de passe » : il tourne dans le navigateur. Rien de ce fichier ne contacte un serveur.
// Le mot de passe ne quitte jamais la page ; seuls les drapeaux par service sont envoyés.

/** Lit un CSV (guillemets, virgules et sauts de ligne dans les champs). Rend des lignes de champs. */
export function lireCsv(texte) {
  const lignes = [];
  let ligne = [], champ = '', guillemets = false;
  const fin = () => { ligne.push(champ); champ = ''; };
  const sauter = () => { fin(); if (ligne.length > 1 || ligne[0] !== '') lignes.push(ligne); ligne = []; };
  const t = texte.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (guillemets) {
      if (c === '"' && t[i + 1] === '"') { champ += '"'; i++; } else if (c === '"') guillemets = false; else champ += c;
    } else if (c === '"') guillemets = true;
    else if (c === ',') fin();
    else if (c === '\n') sauter();
    else if (c !== '\r') champ += c;
  }
  if (champ !== '' || ligne.length) sauter();
  return lignes;
}

const COLONNES = {
  nom: ['name', 'title', 'nom', 'titre'],
  site: ['login_uri', 'url', 'website', 'site', 'uri', 'web site', 'adresse web'],
  mot: ['login_password', 'password', 'mot de passe', 'motdepasse'],
};
const trouver = (entetes, noms) => entetes.findIndex((e) => noms.includes(e));

/** Les comptes d'un export : { nom, site, mot }. L'identifiant (adresse, pseudo) n'est jamais lu. */
export function comptesDe(texte) {
  const [entete, ...lignes] = lireCsv(texte);
  if (!entete) return [];
  const e = entete.map((x) => x.trim().toLowerCase());
  const [n, s, m] = [trouver(e, COLONNES.nom), trouver(e, COLONNES.site), trouver(e, COLONNES.mot)];
  if (m < 0 || (n < 0 && s < 0)) return null;
  return lignes.map((l) => ({ nom: (l[n] ?? '').trim(), site: domaine((l[s] ?? '').split(/\s+/)[0] ?? ''), mot: l[m] ?? '' })).filter((c) => c.nom || c.site);
}

/** Le nom de domaine seul : ni chemin, ni paramètres, ni « www. ». Vide si ce n'est pas un site. */
export function domaine(adresse) {
  const a = adresse.trim();
  if (!a) return '';
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(a) ? a : `https://${a}`;
  if (!URL.canParse(url)) return '';
  const u = new URL(url);
  const hote = u.hostname.replace(/^www\./, '');
  return /^https?:$/.test(u.protocol) && hote.includes('.') && hote.length <= 100 ? hote : '';
}

const COURANTS = ['password', 'motdepasse', 'azerty', 'azertyuiop', 'qwerty', 'qwertyuiop', 'abc123', 'iloveyou', 'letmein', 'admin', 'welcome', 'soleil', 'bonjour'];
/** Faible : court, d'une seule sorte de caractères, une suite, un mot courant. Un jugement d'aide, pas une garantie. */
export function faible(mot) {
  if (mot.length < 10) return true;
  const sortes = [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\d]/u].filter((r) => r.test(mot)).length;
  if (sortes <= 1 && mot.length < 16) return true;
  if (/^(.)\1+$/.test(mot) || new Set(mot).size <= 3) return true;
  const bas = mot.toLowerCase();
  return COURANTS.some((c) => bas === c || bas.replace(/[\d!?.]+$/, '') === c) || '0123456789'.includes(bas) || 'abcdefghijklmnopqrstuvwxyz'.includes(bas);
}

export async function sha1(mot) {
  const h = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(mot));
  return [...new Uint8Array(h)].map((o) => o.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Les empreintes vues dans les fuites publiques, par préfixe de 5 caractères (k-anonymat) : le service ne reçoit que ce préfixe. */
export async function exposes(empreintes, chercher) {
  const parPrefixe = new Map();
  for (const h of new Set(empreintes)) {
    const p = h.slice(0, 5);
    if (!parPrefixe.has(p)) parPrefixe.set(p, []);
    parPrefixe.get(p).push(h.slice(5));
  }
  const touches = new Set();
  const prefixes = [...parPrefixe.keys()];
  for (let i = 0; i < prefixes.length; i += 4) {
    await Promise.all(prefixes.slice(i, i + 4).map(async (p) => {
      const vus = new Set((await chercher(p)).split('\n').map((l) => l.split(':')[0].trim().toUpperCase()));
      for (const fin of parPrefixe.get(p)) if (vus.has(fin)) touches.add(p + fin);
    }));
  }
  return touches;
}

/** Les lignes à envoyer : { n, s, m }, un drapeau par problème. Les mots de passe n'y sont pas. */
export async function lignes(comptes, chercher) {
  const avec = comptes.filter((c) => c.mot !== '');
  const empreintes = await Promise.all(avec.map((c) => sha1(c.mot)));
  const nombre = new Map();
  for (const h of empreintes) nombre.set(h, (nombre.get(h) ?? 0) + 1);
  const touches = await exposes(empreintes, chercher);
  const drapeaux = new Map();
  avec.forEach((c, i) => {
    const h = empreintes[i];
    const m = [];
    if (touches.has(h)) m.push('expose');
    if (nombre.get(h) > 1) m.push('reutilise');
    if (faible(c.mot)) m.push('faible');
    drapeaux.set(c, m);
  });
  return comptes.map((c) => ({ n: (c.nom || c.site).slice(0, 60), s: c.site, m: drapeaux.get(c) ?? [] }));
}
