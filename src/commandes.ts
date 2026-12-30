/** Les gestes d'administration : node dist/commandes.js sauvegarder|restaurer <fichier> */
import { lireConfig, ConfigInvalide } from './config.js';
import { Souci } from './erreurs.js';
import { restaurer, sauvegarder } from './outils/sauvegarde.js';

process.umask(0o077);
const [commande, fichier, ...reste] = process.argv.slice(2);

try {
  if ((commande !== 'sauvegarder' && commande !== 'restaurer') || !fichier || reste.length) throw new Souci('Usage : commandes.js sauvegarder <fichier> | restaurer <fichier>');
  const { DATABASE_URL } = lireConfig();
  if (commande === 'sauvegarder') {
    await sauvegarder(DATABASE_URL, fichier);
    console.log(`Sauvegarde écrite : ${fichier}. Elle contient des données personnelles, et la clé « CLE » se garde à part.`);
  } else {
    const avant = await restaurer(DATABASE_URL, fichier);
    console.log(`Base restaurée.${avant ? ` L’ancienne est gardée dans ${avant} : supprimez-la quand tout va bien.` : ''} Au démarrage, les envois restent en pause jusqu’à relecture s’il y en a eu depuis cette sauvegarde.`);
  }
} catch (e) {
  console.error(e instanceof Souci || e instanceof ConfigInvalide ? e.message : e);
  process.exitCode = 1;
}
