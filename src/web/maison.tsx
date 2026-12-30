import type { Child } from 'hono/jsx';
import { Geste, Scene } from './mise-en-page.js';
import { attrape, pluriel } from './mots.js';
import { csrfDe } from './securite.js';
import { conseillees, expediteurPret } from './societes.js';
import type { Page, Visite } from './types.js';

const CONSEILS = [
  'Un mot de passe différent par site : un gestionnaire de mots de passe s’en souvient pour vous.',
  'Activez la double vérification sur votre boîte mail : c’est la clé de tout le reste.',
  'Un formulaire demande votre numéro sans raison ? Laissez la case vide.',
  'Un message urgent qui réclame un clic ? Prenez le temps : les fantômes aiment la précipitation.',
  'Mettez à jour téléphone et ordinateur dès qu’ils le proposent.',
];

interface Suite { titre: string; texte: string; bouton?: Child }

/** La prochaine chose à faire, et une seule. */
async function suite(v: Visite): Promise<Suite> {
  const aller = (href: string, texte: string) => <a class="bouton" href={href}>{texte}</a>;
  const e = v.espace;
  if ((await e.preferences()).revue) return { titre: 'Vérifiez vos envois', texte: 'Le service est reparti d’une ancienne sauvegarde. Rien ne part avant votre relecture.', bouton: aller('/revue', 'Relire mes envois') };
  if (!(await e.profil())) return { titre: 'Présentez-vous', texte: 'Les sociétés ont besoin de savoir qui vous êtes.', bouton: aller('/profil', 'Remplir mon profil') };
  if (!(await expediteurPret(v))) return { titre: 'Reliez votre boîte mail', texte: 'Vos lettres partiront de chez vous.', bouton: aller('/messagerie', 'Relier ma boîte') };
  const lettres = await e.lettres();
  const combien = (etat: string) => lettres.filter((l) => l.etat === etat).length;
  if (combien('a_verifier')) return { titre: 'Un envoi à vérifier', texte: 'Le serveur s’est tu en plein envoi. Regardez si le message est parti.', bouton: aller('/verifier', 'Vérifier') };
  if (combien('a_confirmer')) return { titre: 'Confirmez la chasse', texte: `${pluriel(combien('a_confirmer'), 'lettre attend', 'lettres attendent')} votre accord.`, bouton: aller('/envois', 'Relire les lettres') };
  const demandes = await e.demandes();
  const reponse = (await e.reponses()).find((r) => !r.lue && r.demande_id);
  if (reponse) return { titre: 'Une réponse est arrivée', texte: 'Un fantôme a répondu.', bouton: aller(`/demandes/${reponse.demande_id}`, 'Lire la réponse') };
  const coriace = demandes.find((d) => d.etat === 'a_agir');
  if (coriace) return { titre: 'Un fantôme coriace', texte: `${v.d.outils.catalogue.trouver(coriace.courtier)?.nom ?? coriace.courtier} attend quelque chose de vous.`, bouton: aller(`/demandes/${coriace.id}`, 'Voir quoi') };
  const bloquee = lettres.find((l) => l.etat === 'confirmee' && l.erreur);
  if (bloquee) return { titre: 'Une lettre ne part pas', texte: `${bloquee.erreur} Le service réessaie.`, ...(v.d.config.TRANSPORT === 'boite_personnelle' ? { bouton: aller('/messagerie', 'Voir ma messagerie') } : {}) };
  const neuves = await conseillees(v);
  if (neuves.length) {
    return {
      titre: 'Des fantômes à chasser',
      texte: `${pluriel(neuves.length, 'société pourrait', 'sociétés pourraient')} garder des informations sur vous.`,
      bouton: <Geste action="/demandes/preparer-tout" csrf={csrfDe(v)}><button>Préparer les lettres</button></Geste>,
    };
  }
  const traces = await v.suivi.radar.resume();
  if (traces.prochaine) return { titre: 'Une trace à regarder', texte: traces.prochaine.titre, bouton: aller(`/traces/${traces.prochaine.id}`, 'Voir') };
  const { prochain } = await v.suivi.gestes.resume();
  if (prochain && !combien('confirmee')) return { titre: 'Protégez la maison', texte: `${prochain.titre} (${prochain.duree}).`, bouton: aller('/bouclier', 'Voir comment') };
  return { titre: 'Tout est calme', texte: combien('confirmee') ? 'Vos lettres partent toutes seules.' : 'Rien à faire pour le moment.' };
}

export const maison: Page = {
  chemin: '/', qui: 'personne',
  async rendre(v) {
    const demandes = await v.espace.demandes();
    const attrapes = demandes.filter(attrape).length;
    const prochaine = await suite(v);
    const prefs = await v.espace.preferences();
    return {
      titre: 'Maison', onglet: 'maison',
      corps: (
        <>
          <h1 class="cache">Maison</h1>
          <Scene />
          {demandes.length > 0 && (
            <div class="score">
              <label for="chasse"><strong>{attrapes}</strong> {attrapes > 1 ? 'attrapés' : 'attrapé'} sur {demandes.length}</label>
              <progress id="chasse" max={demandes.length} value={attrapes}>{attrapes}</progress>
            </div>
          )}
          <section class="suite"><h2>{prochaine.titre}</h2><p>{prochaine.texte}</p>{prochaine.bouton}</section>
          {prefs.pause && <p class="message"><a href="/reglages">Les envois sont en pause.</a></p>}
          <p class="conseil">{CONSEILS[Math.floor(v.d.outils.horloge() / 86_400) % CONSEILS.length]}</p>
        </>
      ),
    };
  },
};
