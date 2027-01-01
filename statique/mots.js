// La page « Mes mots de passe » : lit l'export du gestionnaire dans le navigateur, puis envoie seulement un drapeau par service.
import { comptesDe, lignes } from './mots-calcul.js';

const bloc = document.getElementById('mots');
const dire = (texte) => { document.getElementById('mots-etat').textContent = texte; };
const chercher = async (prefixe) => {
  const r = await fetch(`https://api.pwnedpasswords.com/range/${prefixe}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error('refus');
  return r.text();
};

document.getElementById('mots-fichier').addEventListener('change', async (e) => {
  const fichier = e.target.files[0];
  if (!fichier) return;
  try {
    dire(bloc.dataset.lecture);
    const comptes = comptesDe(await fichier.text());
    if (!comptes || !comptes.length) return dire(bloc.dataset.illisible);
    if (comptes.length > 500) return dire(bloc.dataset.trop);
    const envoi = await lignes(comptes, chercher);
    e.target.value = '';
    document.getElementById('mots-lignes').value = JSON.stringify(envoi);
    document.getElementById('mots-forme').submit();
  } catch {
    dire(bloc.dataset.echec);
  }
});
