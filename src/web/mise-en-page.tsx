import type { Child, FC, PropsWithChildren } from 'hono/jsx';
import { LANGUES, type Langue } from '../langues/index.js';
import type { Flash, Onglet } from './types.js';

const ONGLETS: [Onglet, string][] = [['maison', '/'], ['fantomes', '/demandes'], ['courrier', '/envois'], ['plus', '/plus']];

export interface Cadre {
  langue: Langue;
  titre: string;
  onglet?: Onglet | undefined;
  nom?: string | undefined;
  flash?: Flash | undefined;
  script?: boolean | 'mots' | undefined;
  corps: Child;
}

export const MiseEnPage: FC<Cadre> = ({ langue, titre, onglet, nom, flash, script, corps }) => {
  const t = LANGUES[langue].commun;
  return (
  <html lang={langue}>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{titre} · {t.service}</title>
      <link rel="stylesheet" href="/statique/style.css" />
      <link rel="icon" href="/statique/fantome.svg" type="image/svg+xml" />
    </head>
    <body>
      <a class="saut" href="#contenu">{t.allerAuContenu}</a>
      {nom !== undefined && (
        <>
          <header class="haut"><strong><img src="/statique/fantome.svg" alt="" width="24" height="24" /> {t.service}</strong><span>{nom}</span></header>
          <nav aria-label={t.principal}>
            {ONGLETS.map(([cle, chemin]) => <a href={chemin} class={`o-${cle}`} aria-current={onglet === cle ? 'page' : undefined}>{t[cle]}</a>)}
          </nav>
        </>
      )}
      <main id="contenu">
        {flash && <p class="message bien" role="status">{flash.texte}</p>}
        {flash?.secret && <section class="suite"><h2>{flash.secret.titre}</h2><p class="petit">{t.affiche1fois}</p><pre class="copier">{flash.secret.valeur}</pre></section>}
        {corps}
      </main>
      {script === 'mots' ? <script type="module" src="/statique/mots.js"></script> : script && <script src="/statique/cle.js" defer></script>}
    </body>
  </html>
  );
};

/** Le formulaire de tout geste : jeton anti-CSRF compris. */
export const Geste: FC<PropsWithChildren<{ action: string; csrf: string }>> = ({ action, csrf, children }) => (
  <form method="post" action={action}><input type="hidden" name="csrf" value={csrf} />{children}</form>
);

export const Scene: FC = () => (
  <div class="scene"><img src="/statique/maison.svg" alt="" width="360" height="160" /><img class="flotte" src="/statique/fantome.svg" alt="" width="64" height="64" /></div>
);
