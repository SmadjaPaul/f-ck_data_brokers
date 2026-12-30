/** Là où une demande coince, et la parade. Liste fermée, en mots simples ; le texte de loi est à part. */
import type { OBSTACLES_CLES } from './schema.js';

export interface Obstacle { nom: string; parade: string; loi?: string }
export const OBSTACLES: Record<(typeof OBSTACLES_CLES)[number], Obstacle> = {
  piece_identite: { nom: 'Pièce d’identité demandée', parade: 'Elle ne se justifie qu’en cas de doute raisonnable sur qui vous êtes. Proposez une autre preuve et n’envoyez jamais une pièce complète.', loi: 'RGPD, article 12, paragraphe 6.' },
  formulaire_oblige: { nom: 'Formulaire imposé', parade: 'Une demande par e-mail reste valable. Si le formulaire est court et sur leur site officiel, c’est souvent plus rapide.', loi: 'RGPD, article 12, paragraphes 2 et 3.' },
  lien_a_confirmer: { nom: 'Lien à confirmer', parade: 'Ouvrez-le vous-même, après avoir vérifié que l’adresse est bien celle de la société.' },
  compte_oblige: { nom: 'Compte à créer', parade: 'En principe, un compte ne peut pas être exigé pour exercer vos droits. Redemandez par e-mail.', loi: 'RGPD, article 12, paragraphe 2.' },
  donnees_publiques: { nom: '« Ces données sont publiques »', parade: 'Une donnée publique reste une donnée personnelle. Opposez-vous en expliquant votre situation, et faites d’abord corriger la source, par exemple le registre.', loi: 'RGPD, articles 4 et 21.' },
  pas_responsable: { nom: '« Ce n’est pas nous »', parade: 'Demandez-leur qui est le responsable de vos données, et comment le joindre.', loi: 'RGPD, articles 15 et 26.' },
  identifiant_publicitaire: { nom: 'Ils ne connaîtraient qu’un cookie', parade: 'La société dit ne vous connaître que par un identifiant publicitaire. Demandez lequel il lui faut et comment le trouver, et opposez-vous au suivi.', loi: 'RGPD, articles 11 et 21.' },
  reapparition: { nom: 'Vos données reviennent', parade: 'Demandez à être inscrit sur leur liste d’opposition, et d’où viennent les données.', loi: 'RGPD, articles 14, 15 et 21.' },
  silence: { nom: 'Pas de réponse', parade: 'Ils ont en principe un mois. Relancez une fois, puis une plainte à la CNIL devient possible.', loi: 'RGPD, articles 12, paragraphe 3, et 77.' },
  refus: { nom: 'Refus', parade: 'Demandez le motif précis. L’opposition à la prospection s’applique sans condition. Vous pouvez saisir la CNIL.', loi: 'RGPD, articles 12, paragraphe 4, 21 et 77.' },
  hors_europe: { nom: 'Société hors d’Europe', parade: 'Le droit européen peut s’appliquer si elle vous cible ou vous suit, mais le faire respecter est incertain. Faites aussi retirer les résultats des moteurs de recherche.', loi: 'RGPD, article 3.' },
  page_cachee: { nom: 'Page introuvable', parade: 'Cherchez « vie privée » ou « données personnelles » en bas du site, ou écrivez à leur délégué à la protection des données.' },
  paiement: { nom: 'On vous demande de payer', parade: 'En principe, c’est gratuit. Ne payez pas : rappelez-le par écrit.', loi: 'RGPD, article 12, paragraphe 5.' },
  reponse_automatique: { nom: 'Réponse déjà vue comme automatique', parade: 'C’est un signal, pas une preuve : un modèle de réponse suffit à l’expliquer. Demandez des preuves, puis faites une nouvelle demande d’accès.', loi: 'RGPD, articles 12, paragraphe 3, et 15.' },
  autre: { nom: 'Autre difficulté', parade: 'Gardez une trace écrite et demandez une réponse claire, avec ses raisons.' },
};
