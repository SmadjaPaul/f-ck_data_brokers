import type { Child } from 'hono/jsx';
import { Geste, Scene } from './mise-en-page.js';
import { attrape, direErreur } from './mots.js';
import { csrfDe } from './securite.js';
import { aPreparer, conseillees, expediteurPret, lotEtranger } from './societes.js';
import { geste } from './suivi.js';
import type { Page, Visite } from './types.js';

interface Suite { titre: string; texte: string; bouton?: Child }

/** La prochaine chose à faire, et une seule. */
async function suite(v: Visite): Promise<Suite> {
  const aller = (href: string, texte: string) => <a class="bouton" href={href}>{texte}</a>;
  const e = v.espace;
  const t = v.t.maison;
  const vers = (carte: { titre: string; texte: string; bouton: string }, href: string): Suite => ({ titre: carte.titre, texte: carte.texte, bouton: aller(href, carte.bouton) });
  if ((await e.preferences()).revue) return vers(t.revue, '/revue');
  if (!(await e.profil())) return vers(t.profil, '/profil');
  if (!(await expediteurPret(v))) return vers(t.boite, '/messagerie');
  const lettres = await e.lettres();
  const combien = (etat: string) => lettres.filter((l) => l.etat === etat).length;
  if (combien('a_verifier')) return vers(t.verifier, '/verifier');
  if (combien('a_confirmer')) return vers({ ...t.confirmer, texte: t.confirmer.texte(combien('a_confirmer')) }, '/envois');
  const demandes = await e.demandes();
  const reponse = (await e.reponses()).find((r) => !r.lue && r.demande_id);
  if (reponse) return vers(t.reponse, `/demandes/${reponse.demande_id}`);
  const coriace = demandes.find((d) => d.etat === 'a_agir');
  if (coriace) return vers({ ...t.coriace, texte: t.coriace.texte(v.d.outils.catalogue.trouver(coriace.courtier)?.nom ?? coriace.courtier) }, `/demandes/${coriace.id}`);
  const bloquee = lettres.find((l) => l.etat === 'confirmee' && l.erreur);
  if (bloquee) {
    const texte = t.bloquee.texte(direErreur(v.t, bloquee.erreur));
    return { titre: t.bloquee.titre, texte, ...(v.d.config.TRANSPORT === 'boite_personnelle' ? { bouton: aller('/messagerie', t.bloquee.bouton) } : {}) };
  }
  const neuves = await conseillees(v);
  if (neuves.length) {
    const etranger = await lotEtranger(v);
    return {
      titre: etranger ? t.chasserEtranger.titre : t.chasser.titre,
      texte: etranger ? t.chasserEtranger.texte(neuves.length) : t.chasser.texte(neuves.length),
      bouton: <Geste action="/demandes/preparer-tout" csrf={csrfDe(v)}><button>{t.chasser.bouton}</button></Geste>,
    };
  }
  const traces = await v.suivi.radar.resume();
  if (traces.prochaine) return vers({ ...t.trace, texte: traces.prochaine.titre }, `/traces/${traces.prochaine.id}`);
  const { prochain } = await v.suivi.gestes.resume();
  if (prochain && !combien('confirmee')) {
    const g = geste(v.t, prochain);
    return vers({ ...t.geste, texte: t.geste.texte(g.titre, g.duree) }, '/bouclier');
  }
  return { titre: t.calme.titre, texte: combien('confirmee') ? t.calme.partent : t.calme.rien };
}

/** Le score global : quatre axes, chacun avec ses points et le geste qui en rapporte. Rien de caché ; chaque axe et le total restent dans leurs bornes. */
export function calculerProtection(m: { profil: boolean; boite: boolean; demandes: number; restantes: number; attrapes: number; faits: number; total: number }) {
  const part = (max: number, num: number, den: number) => (den > 0 ? Math.min(max, Math.max(0, Math.round((max * num) / den))) : 0);
  const axes = [
    { cle: 'miseEnRoute', points: (m.profil ? 10 : 0) + (m.boite ? 10 : 0), max: 20 },
    { cle: 'prevenues', points: part(40, m.demandes, m.demandes + m.restantes), max: 40 },
    { cle: 'effaces', points: part(20, m.attrapes, m.demandes), max: 20 },
    { cle: 'gestes', points: part(20, m.faits, m.total), max: 20 },
  ] as const;
  return { axes, total: Math.min(100, axes.reduce((n, a) => n + a.points, 0)) };
}

async function protection(v: Visite, demandes: readonly { etat: string }[], attrapes: number) {
  const { faits, total } = await v.suivi.gestes.resume();
  return calculerProtection({
    profil: Boolean(await v.espace.profil()), boite: await expediteurPret(v),
    demandes: demandes.length, restantes: (await aPreparer(v)).length, attrapes, faits, total,
  });
}

export const maison: Page = {
  chemin: '/', qui: 'personne',
  async rendre(v) {
    const demandes = await v.espace.demandes();
    const attrapes = demandes.filter(attrape).length;
    const prochaine = await suite(v);
    const globale = await protection(v, demandes, attrapes);
    const prefs = await v.espace.preferences();
    const t = v.t.maison;
    const commune = v.d.config.TRANSPORT === 'expediteur_unique';
    return {
      titre: t.titre, onglet: 'maison',
      corps: (
        <>
          <h1 class="cache">{t.titre}</h1>
          <Scene />
          <section class="score global">
            <label for="protection"><strong>{t.protection.titre}</strong> {t.protection.sur(globale.total)} · {t.protection.palier(globale.total)}</label>
            <progress id="protection" max={100} value={globale.total}>{globale.total}</progress>
            <details><summary>{t.protection.comment}</summary>
              <ul class="menu">{globale.axes.map((a) => <li>{t.protection.axes[a.cle].nom} : {a.points}/{a.max}. {a.points < a.max ? t.protection.axes[a.cle].astuce : t.protection.complet}</li>)}</ul>
            </details>
          </section>
          {demandes.length > 0 && (
            <div class="score">
              <label for="chasse"><strong>{attrapes}</strong> {t.attrapes(attrapes, demandes.length)}</label>
              <progress id="chasse" max={demandes.length} value={attrapes}>{attrapes}</progress>
            </div>
          )}
          <section class="suite"><h2>{prochaine.titre}</h2><p>{prochaine.texte}</p>{prochaine.bouton}</section>
          {prefs.pause && <p class="message"><a href="/reglages">{t.enPause}</a></p>}
          {await v.espace.boiteSourde() && <p class="message">{commune ? t.sourdeCommune : <a href="/messagerie">{t.sourde}</a>}</p>}
          <p class="conseil">{t.conseils[Math.floor(v.d.outils.horloge() / 86_400) % t.conseils.length]}</p>
        </>
      ),
    };
  },
};
