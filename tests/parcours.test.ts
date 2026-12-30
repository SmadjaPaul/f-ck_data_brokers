/** Le service comme en vrai : tous les vrais modules, de faux serveurs de courrier, une personne et son agent. */
import PostalMime from 'postal-mime';
import { afterEach, describe, expect, it } from 'vitest';
import { assembler } from '../src/assemblage.js';
import { DELAI } from '../src/coeur/espace.js';
import { banc, ORIGINE, type Banc } from './banc.js';
import { fausseSource } from './outils.js';
import { certificats, essai, fauxImap, fauxSmtp, HOTE } from './serveurs.js';

const aFermer: (() => unknown)[] = [];
afterEach(async () => { for (const f of aFermer.splice(0)) await f(); });

async function service(env: Record<string, string> = {}) {
  const smtp = await fauxSmtp();
  const imap = await fauxImap();
  const b = await banc({ CA_PRIVEE_FICHIER: certificats().ca, PLAFOND: '3', ...env }, (p) => ({ ...assembler({ ...p, essai: essai({ smtp: smtp.port, imap: imap.port }) }), fuites: fausseSource }));
  aFermer.push(() => b.fermer(), () => { smtp.fermer(); imap.fermer(); });
  const passer = (t: 'envoi' | 'releve' | 'relances') => b.application.planificateur.passer(t);
  const repondre = (a: { de: string; references: string; sujet?: string; vers?: string }, texte: string) => {
    const uid = imap.messages.length + 1;
    imap.messages.push({ uid, brut: `From: ${a.de}\r\nTo: ${a.vers ?? 'moi@example.org'}\r\nSubject: ${a.sujet ?? 'Re'}\r\nMessage-ID: <r${uid}@x.example>\r\nIn-Reply-To: ${a.references}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${texte}\r\n` });
  };
  return { ...b, smtp, imap, passer, repondre };
}
type Navigateur = ReturnType<Banc['navigateur']>;

async function confirmerTout(n: Navigateur): Promise<number> {
  const page = await n.lire('/envois');
  const ids = [...page.matchAll(/name="lettre" value="([^"]+)"/g)].map((m) => m[1]!);
  await n.faire('/envois/confirmer', { lettre: ids, ...Object.fromEntries(ids.map((i) => [`e-${i}`, new RegExp(`name="e-${i}" value="([^"]+)"`).exec(page)![1]!])) });
  return ids.length;
}
const boite = { adresse: 'moi@example.org', motDePasse: 'secret-app', smtpHote: HOTE, imapHote: HOTE, identifiant: 'moi@example.org', preset: 'tls' };
const profil = { nom: 'Ana Exemple', courriels: 'moi@example.org', pays: 'FR', ville: '', codePostal: '' };

describe('de la connexion à l’effacement', () => {
  it('la personne confirme, l’agent prépare, la société répond, la chasse avance', async () => {
    const s = await service();
    const { n, id } = await s.entrer({ sub: 'a', name: 'Ana Exemple' });
    await n.faire('/profil', profil);
    expect(await n.lire('/')).toContain('Reliez votre boîte');
    // Un mauvais mot de passe est dit tout de suite, et rien n'est gardé.
    expect((await n.envoyer('/messagerie', { ...boite, motDePasse: 'faux' })).status).toBe(400);
    expect(await n.faire('/messagerie', boite)).toContain('Boîte reliée');
    expect(JSON.stringify(await s.base.selectFrom('secrets').selectAll().execute())).not.toContain('secret-app');

    // L'agent prépare avec son jeton ; il n'a aucun moyen de confirmer.
    const secret = /ft_[\w-]+/.exec(await n.faire('/agents', { nom: 'robot', niveau: 'preparer' }))![0];
    const outil = async (name: string, args: unknown = {}) => {
      const r = await s.application.app.fetch(new Request(`${ORIGINE}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }));
      return JSON.parse(((await r.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text) as Record<string, never>;
    };
    const { societes } = await outil('societes', { limite: 100 }) as unknown as { societes: { id: string; par_courriel: boolean }[] };
    const choisies = societes.filter((x) => x.par_courriel).slice(0, 4).map((x) => x.id);
    expect(await outil('preparer_demandes', { societes: choisies })).toMatchObject({ preparees: 4 });
    await s.passer('envoi');
    expect(s.smtp.recus).toHaveLength(0);

    expect(await confirmerTout(n)).toBe(4);
    await s.passer('envoi');
    expect(s.smtp.recus).toHaveLength(3); // le plafond du jour
    s.temps.t += 86_400;
    await s.passer('envoi');
    expect(s.smtp.recus).toHaveLength(4);

    // Ce qui est parti est exactement ce qui a été confirmé.
    const lettres = await s.base.selectFrom('lettres').selectAll().where('compte_id', '=', id).orderBy('debut').execute();
    const parti = await PostalMime.parse(s.smtp.recus[0]!);
    const lettre = lettres.find((l) => l.message_id === parti.messageId)!;
    expect({ de: parti.from?.address, a: parti.to?.[0]?.address, objet: parti.subject, corps: parti.text?.trim() }).toEqual({ de: lettre.expediteur, a: lettre.destinataire, objet: lettre.objet, corps: lettre.corps.trim() });

    // Un imposteur ne clôt rien ; la société, si.
    s.repondre({ de: 'dpo@imposteur.example', references: lettre.message_id }, 'Vos données ont été supprimées.');
    await s.passer('releve');
    const etat = async () => (await s.base.selectFrom('demandes').selectAll().where('id', '=', lettre.demande_id).executeTakeFirstOrThrow()).etat;
    expect(await etat()).not.toBe('close');
    s.repondre({ de: lettre.destinataire, references: lettre.message_id }, 'Bonjour,\n\nVos données ont été supprimées.');
    await s.passer('releve');
    expect(await etat()).toBe('close');
    expect(await n.lire('/')).toMatch(/<strong>1<\/strong> attrapé/);

    // Un mois plus tard : des relances à confirmer, puis le dossier de plainte.
    s.temps.t += DELAI;
    await s.entrer({ sub: 'a', name: 'Ana Exemple' }, n);
    await s.passer('relances');
    expect(await confirmerTout(n)).toBe(3);
    await s.passer('envoi');
    const muette = lettres.find((l) => l.demande_id !== lettre.demande_id)!;
    s.temps.t += DELAI;
    const dossier = await n.lire(`/demandes/${muette.demande_id}/dossier`);
    expect(dossier).toContain('mise en demeure');
    expect(dossier).toContain('Relance envoyée à');
    expect(s.journal.join('\n')).not.toMatch(/example\.org|Ana|secret-app/);
    expect([...s.application.interne.routes].length).toBeGreaterThan(0);
    expect(await (await s.application.interne.request('/metrics')).text()).not.toMatch(/erreurs_total\{|Ana|@/);
  });

  it('adresse commune : deux personnes, chacune ne reçoit que ses réponses', async () => {
    const s = await service({ TRANSPORT: 'expediteur_unique', MANDATAIRE: 'Maison Exemple', EXPEDITEUR: 'service@famille.example', SMTP_HOTE: HOTE, SMTP_PORT: '465', SMTP_UTILISATEUR: 'service', SMTP_MOT_DE_PASSE: 'secret-app', IMAP_HOTE: HOTE });
    const [a, z] = [await s.entrer({ sub: 'a', name: 'Ana Exemple' }), await s.entrer({ sub: 'z', name: 'Zoé Exemple' })];
    for (const { n } of [a, z]) {
      await n.faire('/profil', profil);
      const page = await n.lire('/demandes');
      await n.faire('/demandes/preparer', { societe: [/name="societe" value="([^"]+)"/.exec(page)![1]!] });
      await confirmerTout(n);
    }
    await s.passer('envoi');
    expect(s.smtp.recus).toHaveLength(2);
    const sienne = await s.base.selectFrom('lettres').selectAll().where('compte_id', '=', z.id).executeTakeFirstOrThrow();
    // Sans en-tête de fil : seule la sous-adresse dit à qui c'est.
    s.repondre({ de: sienne.destinataire, references: '<inconnu@x.example>', vers: sienne.reponse_a }, 'Merci de nous envoyer une copie de votre pièce d’identité.');
    await s.passer('releve');
    expect((await s.base.selectFrom('reponses').select(['compte_id', 'genre']).execute())).toEqual([{ compte_id: z.id, genre: 'piece_identite' }]);
    expect((await a.n.aller(`/demandes/${sienne.demande_id}`)).status).toBe(404);
  });
});
