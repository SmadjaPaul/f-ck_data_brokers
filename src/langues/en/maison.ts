import { pluriel } from '../pluriel.js';
import type { maison as fr } from '../fr/maison.js';

const p = pluriel('en-GB');

export const maison: typeof fr = {
  titre: 'Home',
  attrapes: (_n: number, total: number) => `caught out of ${total}`,
  enPause: 'Sending is paused.',
  sourde: 'Your mailbox can no longer be read: replies may be waiting. Link it again.',
  sourdeCommune: 'The shared mailbox can no longer be read: replies may be waiting. Tell the person who runs this service. No follow-up is prepared until then.',
  conseils: [
    'A different password for every site: a password manager remembers them for you.',
    'Turn on two-step verification for your email: it is the key to everything else.',
    'A form asks for your phone number for no reason? Leave it blank.',
    'An urgent message wants a click? Take your time: ghosts love a rush.',
    'Update your phone and computer as soon as they offer it.',
  ],
  revue: { titre: 'Check what was sent', texte: 'The service restarted from an old backup. Nothing is sent until you have looked.', bouton: 'Check my letters' },
  profil: { titre: 'Introduce yourself', texte: 'Companies need to know who you are.', bouton: 'Fill in my profile' },
  boite: { titre: 'Connect your mailbox', texte: 'Your letters will be sent from your own address.', bouton: 'Connect my mailbox' },
  verifier: { titre: 'One send to check', texte: 'The server went silent in the middle of sending. See whether the message went out.', bouton: 'Check' },
  confirmer: { titre: 'Confirm the hunt', texte: (n: number) => `${p(n, 'letter is', 'letters are')} waiting for your approval.`, bouton: 'Read the letters' },
  reponse: { titre: 'A reply has arrived', texte: 'A ghost has answered.', bouton: 'Read the reply' },
  coriace: { titre: 'A stubborn ghost', texte: (nom: string) => `${nom} wants something from you.`, bouton: 'See what' },
  bloquee: { titre: 'A letter is stuck', texte: (erreur: string) => `${erreur} The service will try again.`, bouton: 'See my mailbox' },
  chasser: { titre: 'Ghosts to hunt', texte: (n: number) => `${p(n, 'company may', 'companies may')} be keeping information about you.`, bouton: 'Prepare the letters' },
  chasserEtranger: { titre: 'Companies outside France', texte: (n: number) => `${p(n, 'foreign company may', 'foreign companies may')} be keeping information about you. Their letter is in English, with the same rights: that is why they come after the ones that write in French.`, bouton: 'Prepare the letters' },
  protection: {
    titre: 'Protection', sur: (n: number) => `${n} out of 100`,
    palier: (n: number): string => (n >= 90 ? 'very well protected' : n >= 65 ? 'well protected' : n >= 30 ? 'on the way' : 'just starting'),
    comment: 'This score measures the steps you have taken, not whether companies still hold your data. How it is worked out',
    complet: 'Complete.',
    axes: {
      miseEnRoute: { nom: 'Getting started', astuce: 'Fill in your profile and connect the sending mailbox.' },
      prevenues: { nom: 'Companies told', astuce: 'Prepare and confirm the letters that are waiting.' },
      effaces: { nom: 'Data erased', astuce: 'Each company that confirms erasure earns points.' },
      gestes: { nom: 'Prevention steps', astuce: 'Do a step from “My shield”.' },
    },
  },
  trace: { titre: 'A trace to look at', bouton: 'View' },
  geste: { titre: 'Protect the house', texte: (titre: string, duree: string) => `${titre} (${duree}).`, bouton: 'See how' },
  calme: { titre: 'All is quiet', partent: 'Your letters are sent on their own.', rien: 'Nothing to do for now.' },
};
