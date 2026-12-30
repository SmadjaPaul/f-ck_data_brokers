/** Des règles pour qui n'est pas technicien, tenues sur toutes les pages et dans chaque langue. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LANGUES, type Langue } from '../src/langues/index.js';
import { ACTIONS, PAGES } from '../src/web/app.js';
import { Suivi } from '../src/suivi/suivi.js';
import { banc, installer, ORIGINE, type Banc } from './banc.js';
import { courtier } from './outils.js';

const principal = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';

/** Sans les blocs de cette sorte, ceux qu'ils contiennent compris. */
function sans(html: string, balise: string, ouvrante: RegExp): string {
  let rendu = '';
  let dedans = 0;
  for (const bout of html.split(new RegExp(`(<${balise}[^>]*>|</${balise}>)`))) {
    if (bout.startsWith(`<${balise}`) && (dedans || ouvrante.test(bout))) dedans++;
    else if (bout === `</${balise}>` && dedans) dedans--;
    else if (!dedans) rendu += bout;
  }
  return rendu;
}
const texte = (html: string) => html.replace(/<[^>]+>/g, ' ');
/** Ce que la personne lit d'emblée : ni les coulisses, ni les textes à envoyer ou reçus, ni les champs scellés. */
const enVue = (html: string) => texte(sans(sans(sans(principal(html), 'details', /coulisses/), 'pre', /./), 'dd', /./));
const JARGON = /\b(RGPD|GDPR|IMAP|SMTP|OIDC|MCP|TLS|API|CSRF|JSON)\b|\bjeton|\btoken/i;

describe.each(Object.keys(LANGUES) as Langue[])('au téléphone, en %s', (langue) => {
  type Navigateur = ReturnType<Banc['navigateur']>;
  let b: Banc;
  beforeAll(async () => { b = await banc(); b.navigateurs.langue = langue; });
  afterAll(() => b.fermer());

  const ouvertes = () => PAGES.filter((p) => p.qui === 'personne' && (p.si?.({ config: b.config, identite: b.application.identite } as never) ?? true));
  const fixes = () => ouvertes().filter((p) => !p.chemin.includes(':'));
  const profil = (n: Navigateur) => n.faire('/profil', { nom: 'Dominique Exemple', courriels: 'dominique@example.org', pays: 'FR', ville: '', codePostal: '' });

  it('au premier usage, aucune page n’est une impasse', async () => {
    const { n } = await b.entrer({ sub: 'neuve' });
    for (const page of fixes()) expect(principal(await n.lire(page.chemin)), page.chemin).toMatch(/<a [^>]*href=|<button/);
  });

  it('de la connexion à la première lettre, aucun bouton proposé ne mène à une erreur', async () => {
    const { n } = await b.entrer({ sub: 'pas-a-pas' });
    const etapes = [async () => {}, () => profil(n), () => n.faire('/messagerie', { adresse: 'boite@example.org', motDePasse: 'mot de passe', preset: 'tls' })];
    for (const etape of etapes) {
      await etape();
      for (const page of fixes()) {
        for (const [, action, corps] of (await n.lire(page.chemin)).matchAll(/<form method="post" action="([^"]+)">([\s\S]*?)<\/form>/g)) {
          // Les seuls formulaires qui partent d'un doigt : rien à saisir ni à cocher.
          if (action === '/deconnexion' || /<(select|textarea)|<input(?![^>]*type="hidden")/.test(corps!)) continue;
          const champs = Object.fromEntries([...corps!.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m): [string, string] => [m[1]!, m[2]!]).filter(([nom]) => nom !== 'csrf'));
          // Le bouton touché part avec le formulaire : le premier qui porte un nom.
          const bouton = /<button[^>]* name="([^"]+)" value="([^"]*)"/.exec(corps!);
          if (bouton) champs[bouton[1]!] = bouton[2]!;
          expect((await n.envoyer(action!, champs)).status, `${page.chemin} → ${action}`).toBe(303);
        }
      }
    }
  });

  it('un geste refusé ramène à son formulaire, et jamais ailleurs', async () => {
    const { n } = await b.entrer({ sub: 'refus' });
    const depuis = async (chemin: string, referer: string) => n.aller(chemin, {
      method: 'POST', body: new URLSearchParams({ csrf: 'perime' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGINE, referer },
    });
    for (const action of ACTIONS) {
      const chemin = action.chemin.replace(':id', 'x');
      const page = await (await depuis(chemin, `${ORIGINE}/profil`)).text();
      expect(principal(page), chemin).toContain(`href="/profil">${LANGUES[langue].commun.reessayer}`);
    }
    for (const referer of ['https://ailleurs.example/piege', `${ORIGINE}//ailleurs.example/piege`, 'pas une adresse', '']) {
      expect(principal(await (await depuis('/profil', referer)).text()), referer).not.toContain('ailleurs.example');
    }
  });

  it('ni jargon mis en avant, ni date de machine', async () => {
    const { n, id } = await b.entrer({ sub: 'remplie' });
    await installer(n, 'Dominique Exemple', [courtier(1).id]);
    const suivi = new Suivi(b.base, id, { genre: 'personne' }, () => b.temps.t);
    const trace = await suivi.radar.ajouter({ titre: 'Un annuaire', lien: 'https://annuaire.example/d' });
    const demande = await b.base.selectFrom('demandes').select('id').where('compte_id', '=', id).executeTakeFirstOrThrow();
    for (const page of ouvertes()) {
      const chemin = page.chemin.replace(':id', page.chemin.startsWith('/demandes/') ? demande.id : page.chemin.startsWith('/traces/') ? trace.id : courtier(1).id);
      const html = await n.lire(chemin);
      expect(enVue(html), chemin).not.toMatch(JARGON);
      // Les coulisses comprises : une date se lit comme les autres.
      expect(texte(sans(principal(html), 'pre', /./)), chemin).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    }
    const { commun, soucis } = LANGUES[langue];
    for (const phrase of [...Object.values(commun), ...Object.values(soucis)]) if (typeof phrase === 'string') expect(phrase).not.toMatch(JARGON);
  });
});
