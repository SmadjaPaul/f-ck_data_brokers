import { pluriel } from '../pluriel.js';

const p = pluriel('fr-FR');

export const maison = {
  titre: 'Maison',
  attrapes: (n: number, total: number) => `${n > 1 ? 'attrapés' : 'attrapé'} sur ${total}`,
  enPause: 'Les envois sont en pause.',
  sourde: 'Votre boîte ne se lit plus : des réponses attendent peut-être. Reliez-la de nouveau.',
  sourdeCommune: 'La boîte commune ne se lit plus : des réponses attendent peut-être. Prévenez la personne qui tient ce service. Aucune relance n’est préparée d’ici là.',
  conseils: [
    'Un mot de passe différent par site : un gestionnaire de mots de passe s’en souvient pour vous.',
    'Activez la double vérification sur votre boîte mail : c’est la clé de tout le reste.',
    'Un formulaire demande votre numéro sans raison ? Laissez la case vide.',
    'Un message urgent qui réclame un clic ? Prenez le temps : les fantômes aiment la précipitation.',
    'Mettez à jour téléphone et ordinateur dès qu’ils le proposent.',
  ],
  revue: { titre: 'Vérifiez vos envois', texte: 'Le service est reparti d’une ancienne sauvegarde. Rien ne part avant votre relecture.', bouton: 'Relire mes envois' },
  profil: { titre: 'Présentez-vous', texte: 'Les sociétés ont besoin de savoir qui vous êtes.', bouton: 'Remplir mon profil' },
  boite: { titre: 'Reliez votre boîte mail', texte: 'Vos lettres partiront de chez vous.', bouton: 'Relier ma boîte' },
  verifier: { titre: 'Un envoi à vérifier', texte: 'Le serveur s’est tu en plein envoi. Regardez si le message est parti.', bouton: 'Vérifier' },
  confirmer: { titre: 'Confirmez la chasse', texte: (n: number) => `${p(n, 'lettre attend', 'lettres attendent')} votre accord.`, bouton: 'Relire les lettres' },
  reponse: { titre: 'Une réponse est arrivée', texte: 'Un fantôme a répondu.', bouton: 'Lire la réponse' },
  coriace: { titre: 'Un fantôme coriace', texte: (nom: string) => `${nom} attend quelque chose de vous.`, bouton: 'Voir quoi' },
  bloquee: { titre: 'Une lettre ne part pas', texte: (erreur: string) => `${erreur} Le service réessaie.`, bouton: 'Voir ma messagerie' },
  chasser: { titre: 'Des fantômes à chasser', texte: (n: number) => `${p(n, 'société pourrait', 'sociétés pourraient')} garder des informations sur vous.`, bouton: 'Préparer les lettres' },
  chasserEtranger: { titre: 'Des sociétés hors de France', texte: (n: number) => `${p(n, 'société étrangère pourrait', 'sociétés étrangères pourraient')} garder des informations sur vous. Leur lettre part en anglais, avec les mêmes droits : c’est pourquoi elles sont proposées à part, après celles qui écrivent en français.`, bouton: 'Préparer les lettres' },
  protection: {
    titre: 'Protection', sur: (n: number) => `${n} sur 100`,
    palier: (n: number): string => (n >= 90 ? 'très bien protégé' : n >= 65 ? 'bien protégé' : n >= 30 ? 'en route' : 'au départ'),
    comment: 'Ce score mesure les gestes faits, pas l’absence de vos données chez les sociétés. Comment il se calcule',
    complet: 'Complet.',
    axes: {
      miseEnRoute: { nom: 'Mise en route', astuce: 'Remplissez votre profil et reliez la boîte d’envoi.' },
      prevenues: { nom: 'Sociétés prévenues', astuce: 'Préparez et confirmez les lettres qui attendent.' },
      effaces: { nom: 'Données effacées', astuce: 'Chaque société qui confirme l’effacement rapporte des points.' },
      gestes: { nom: 'Gestes de prévention', astuce: 'Faites un geste de « Mon bouclier ».' },
    },
  },
  trace: { titre: 'Une trace à regarder', bouton: 'Voir' },
  geste: { titre: 'Protégez la maison', texte: (titre: string, duree: string) => `${titre} (${duree}).`, bouton: 'Voir comment' },
  calme: { titre: 'Tout est calme', partent: 'Vos lettres partent toutes seules.', rien: 'Rien à faire pour le moment.' },
};
