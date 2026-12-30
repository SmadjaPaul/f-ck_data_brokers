// La page de clé d'accès : le seul endroit du service qui utilise du JavaScript.
const bloc = document.getElementById('cle');
// Les textes viennent du serveur, dans la langue de la personne : attributs data-* du bloc.
const dire = (texte) => { document.getElementById('etat').textContent = texte; };
const octets = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const texte = (tampon) => btoa(String.fromCharCode(...new Uint8Array(tampon))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const reference = (c) => ({ ...c, id: octets(c.id) });

async function appeler(chemin, entetes, corps) {
  const reponse = await fetch('/api/auth/passkey/' + chemin, {
    method: corps ? 'POST' : 'GET', credentials: 'same-origin',
    headers: corps ? { ...entetes, 'content-type': 'application/json' } : entetes,
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const lu = await reponse.json().catch(() => ({}));
  if (!reponse.ok) throw new Error(lu.message || 'refus');
  return lu;
}

async function creer(invitation) {
  const entetes = invitation ? { 'x-invitation': invitation } : {};
  const o = await appeler('generate-register-options', entetes);
  const c = await navigator.credentials.create({ publicKey: {
    ...o, challenge: octets(o.challenge), user: { ...o.user, id: octets(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map(reference),
  } });
  await appeler('verify-registration', entetes, { createSession: Boolean(invitation), response: {
    id: c.id, rawId: texte(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(),
    response: { clientDataJSON: texte(c.response.clientDataJSON), attestationObject: texte(c.response.attestationObject), transports: c.response.getTransports?.() ?? [] },
  } });
}

async function entrer() {
  const o = await appeler('generate-authenticate-options', {});
  const c = await navigator.credentials.get({ publicKey: { ...o, challenge: octets(o.challenge), allowCredentials: (o.allowCredentials || []).map(reference) } });
  const r = c.response;
  await appeler('verify-authentication', {}, { response: {
    id: c.id, rawId: texte(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(),
    response: { clientDataJSON: texte(r.clientDataJSON), authenticatorData: texte(r.authenticatorData), signature: texte(r.signature), userHandle: r.userHandle ? texte(r.userHandle) : undefined },
  } });
}

// Le code d'invitation arrive après le « # » : le navigateur ne l'envoie jamais dans une adresse.
const champ = document.getElementById('code');
function lireLien() {
  const recu = location.hash.slice(1);
  if (!recu || !champ) return;
  history.replaceState(null, '', location.pathname);
  champ.value = recu;
  document.getElementById('invitation').open = true;
}
lireLien();
// Coller le lien dans l'onglet déjà ouvert ne recharge pas la page.
addEventListener('hashchange', lireLien);

async function faire(action, suite) {
  dire(bloc.dataset.attente);
  try {
    await action();
    location.assign(suite);
  } catch (e) {
    dire(e.name === 'NotAllowedError' ? bloc.dataset.annule : bloc.dataset.echec);
  }
}

if (bloc && window.PublicKeyCredential) {
  bloc.addEventListener('click', (e) => {
    const geste = e.target.closest('button')?.dataset.geste;
    if (geste === 'entrer') faire(entrer, '/');
    if (geste === 'creer') faire(() => creer(champ.value.trim()), '/');
    if (geste === 'ajouter') faire(() => creer(''), '/reglages');
  });
} else if (bloc) dire(bloc.dataset.incompatible);
