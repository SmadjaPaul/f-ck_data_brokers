/** Après un échec ou un refus de la personne, il reste toujours quelque chose à faire, à l'écran. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Espace } from '../src/coeur/espace.js';
import { GENRES_LETTRE, type GenreLettre, type GenreReponse } from '../src/coeur/types.js';
import { JOUR } from '../src/horloge.js';
import { banc, installer, type Banc } from './banc.js';
import { courtier, toutConfirmer } from './outils.js';

const S = courtier(1).id;
let b: Banc;
beforeAll(async () => { b = await banc(); });
afterAll(() => b.fermer());

let numero = 0;
/** Une personne neuve, sa demande, et une lettre du genre voulu qui attend son accord. */
async function avec(genre: GenreLettre) {
  b.transport.verdict = { etat: 'partie' };
  const sub = `p${++numero}`;
  const { n, id } = await b.entrer({ sub, name: `Personne ${sub}` });
  await installer(n, `Personne ${sub}`, [S]);
  const moi = new Espace(b.application.outils, id, { genre: 'personne' });
  const service = new Espace(b.application.outils, id, { genre: 'service' });
  const lettres = async () => (await moi.lettres()).filter((l) => l.genre === genre);
  const enAttente = async () => (await lettres()).filter((l) => l.etat === 'a_confirmer').length;
  const demande = async () => (await moi.demandes())[0];
  const envoyer = async () => { b.temps.t += 60; await toutConfirmer(moi); await b.application.file.vider(); };
  const recevoir = async (lu: GenreReponse) => {
    const l = (await moi.lettres({ etats: ['partie'] })).at(-1)!;
    await service.recevoir({ messageId: `<r${++numero}>`, de: `dpo@${S.replace('-', '')}.example`, objet: 'Re', texte: 'x', references: [l.message_id], a: [], recu: b.temps.t, automatique: false }, () => lu);
  };
  /** La première lettre est partie il y a plus d'un mois. */
  const vieillir = async () => {
    for (const [table, champ] of [['demandes', 'envoyee'], ['lettres', 'debut']] as const) await b.base.updateTable(table).set({ [champ]: b.temps.t - 32 * JOUR }).where('compte_id', '=', id).execute();
  };
  if (genre !== 'demande') {
    await envoyer();
    if (genre === 'relance') { await vieillir(); await service.preparerRelances(); }
    else {
      await recevoir(genre === 'preuves' ? 'effacee' : 'refus');
      if (genre !== 'reponse') {
        for (const l of await moi.lettres({ etats: ['a_confirmer'] })) await moi.ecarter(l.id);
        await moi.preparerSuite((await demande())!.id, genre);
      }
    }
  }
  expect(await enAttente()).toBe(1);
  return { n, id, moi, service, lettres, enAttente, demande, envoyer, recevoir };
}
type Scene = Awaited<ReturnType<typeof avec>>;

/** Les formulaires d'une page, avec leurs champs cachés et leurs cases : ce qu'un doigt peut faire. */
const formulaires = (page: string) => [...page.matchAll(/<form[^>]*action="([^"]+)"[^>]*>(.*?)<\/form>/gs)].map(([, action, corps]) => ({
  action: action!,
  champs: Object.fromEntries([...corps!.matchAll(/type="(?:hidden|checkbox)" name="(?!csrf)([^"]+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!])),
}));
/** L'écran de la demande, ou la liste quand la demande a été abandonnée. */
const ecran = async (s: Scene) => { const d = await s.demande(); return s.n.lire(d ? `/demandes/${d.id}` : '/demandes'); };

const EVENEMENTS: Record<string, (s: Scene) => Promise<unknown>> = {
  'écartée': async (s) => s.n.faire(`/lettres/${(await s.lettres()).find((l) => l.etat === 'a_confirmer')!.id}/ecarter`),
  'refusée par le serveur': async (s) => { b.transport.verdict = { etat: 'refusee', erreur: '550' }; await s.envoyer(); b.transport.verdict = { etat: 'partie' }; },
  'non remise': async (s) => { await s.envoyer(); await s.recevoir('rebond'); },
};

describe.each(GENRES_LETTRE)('lettre « %s »', (genre) => {
  it.each(Object.keys(EVENEMENTS))('%s : elle se refait depuis l’écran', async (evenement) => {
    const s = await avec(genre);
    await EVENEMENTS[evenement]!(s);
    for (const f of formulaires(await ecran(s))) {
      if (await s.enAttente()) break;
      if (!/\/(classer|lu|ecarter|notes|preparer-tout)$/.test(f.action)) await s.n.envoyer(f.action, f.champs);
    }
    expect(await s.enAttente()).toBe(1);
  });
});

it('une première lettre refusée se laisse tomber : la société est de nouveau libre', async () => {
  const s = await avec('demande');
  await EVENEMENTS['refusée par le serveur']!(s);
  const laisser = formulaires(await ecran(s)).find((f) => f.action.endsWith('/ecarter'));
  await s.n.faire(laisser!.action);
  expect(await s.demande()).toBeUndefined();
});

it('une relance écartée par la personne ne revient pas seule', async () => {
  const s = await avec('relance');
  await EVENEMENTS['écartée']!(s);
  b.temps.t += 60;
  expect(await s.service.preparerRelances()).toBe(0);
  expect(await s.enAttente()).toBe(0);
});

const RETRAITS: Record<string, (s: Scene) => Promise<unknown>> = {
  'messagerie coupée puis reliée': async (s) => {
    const boite = b.messagerie.boites.get(s.id)!;
    await b.messagerie.delier(s.id);
    await s.moi.reecrire();
    await b.messagerie.relier(s.id, boite);
  },
  'demande classée puis rouverte': async (s) => { const d = await s.demande(); await s.moi.classer(d!.id, 'effacee'); await s.moi.classer(d!.id, 'recue'); },
  'écartée par un agent': async (s) => new Espace(b.application.outils, s.id, { genre: 'agent', nom: 'robot', niveau: 'preparer' }).ecarter((await s.lettres())[0]!.id),
};
it.each(Object.keys(RETRAITS))('une relance retirée sans choix de la personne (%s) se refait seule', async (retrait) => {
  const s = await avec('relance');
  await RETRAITS[retrait]!(s);
  expect(await s.enAttente()).toBe(0);
  expect(await s.service.preparerRelances()).toBe(1);
});
