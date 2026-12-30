import type { Child, FC, PropsWithChildren } from 'hono/jsx';
import type { Flash, Onglet } from './types.js';

const ONGLETS: [Onglet, string, string][] = [['maison', '/', 'Maison'], ['fantomes', '/demandes', 'Fantômes'], ['courrier', '/envois', 'Courrier'], ['plus', '/plus', 'Plus']];

export interface Cadre {
  titre: string;
  onglet?: Onglet | undefined;
  nom?: string | undefined;
  flash?: Flash | undefined;
  script?: boolean | undefined;
  corps: Child;
}

export const MiseEnPage: FC<Cadre> = ({ titre, onglet, nom, flash, script, corps }) => (
  <html lang="fr">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{titre} · Chasse aux fantômes</title>
      <link rel="stylesheet" href="/statique/style.css" />
      <link rel="icon" href="/statique/fantome.svg" type="image/svg+xml" />
    </head>
    <body>
      <a class="saut" href="#contenu">Aller au contenu</a>
      {nom !== undefined && (
        <>
          <header class="haut"><strong><img src="/statique/fantome.svg" alt="" width="24" height="24" /> Chasse aux fantômes</strong><span>{nom}</span></header>
          <nav aria-label="Principal">
            {ONGLETS.map(([cle, chemin, texte]) => <a href={chemin} class={`o-${cle}`} aria-current={onglet === cle ? 'page' : undefined}>{texte}</a>)}
          </nav>
        </>
      )}
      <main id="contenu">
        {flash && <p class="message bien" role="status">{flash.texte}</p>}
        {flash?.secret && <section class="suite"><h2>{flash.secret.titre}</h2><p class="petit">Affiché une seule fois : copiez-le maintenant.</p><pre class="copier">{flash.secret.valeur}</pre></section>}
        {corps}
      </main>
      {script && <script src="/statique/cle.js" defer></script>}
    </body>
  </html>
);

/** Le formulaire de tout geste : jeton anti-CSRF compris. */
export const Geste: FC<PropsWithChildren<{ action: string; csrf: string }>> = ({ action, csrf, children }) => (
  <form method="post" action={action}><input type="hidden" name="csrf" value={csrf} />{children}</form>
);

export const Scene: FC = () => (
  <div class="scene"><img src="/statique/maison.svg" alt="" width="360" height="160" /><img class="flotte" src="/statique/fantome.svg" alt="" width="64" height="64" /></div>
);
