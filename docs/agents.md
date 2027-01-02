# Relier son agent

[English](en/agents.md)

Un agent personnel (Claude Code, un assistant à vous, un script) peut lire votre espace et préparer le travail par [MCP](https://modelcontextprotocol.io). Il ne confirme jamais : l'envoi se décide sur la page web.

Le serveur est éteint tant que `MCP_ACTIF=1` n'est pas posé.

## Un jeton par personne

Chacun crée le sien dans l'interface web, page « Mes agents » (`/agents`), lui donne un nom et un niveau. Le secret n'est montré qu'une fois ; il expire au bout de 90 jours et se coupe à tout moment.

Adresse : `https://donnees.example.org/mcp`, en « Streamable HTTP », avec l'en-tête `Authorization: Bearer <jeton>`.

```sh
claude mcp add --transport http fantomes https://donnees.example.org/mcp --header "Authorization: Bearer $JETON"
```

Ne partagez pas un jeton : il ouvre tout l'espace de la personne qui l'a créé, et le journal ne saurait plus qui a fait quoi.

## Sans jeton : par la passerelle

Quand `PASSERELLE_GRAINE` est posée (au moins 32 caractères, la même que celle de la passerelle MCP), la passerelle calcule pour chaque personne une clé `fg_` + sha256(`graine:fantomes:identifiant du compte`) : personne ne crée ni ne colle rien. La clé ouvre le compte dont elle est le calcul, niveau « préparer », avec les mêmes gardes (compte actif, présence) ; aucun outil ne confirme ni n'envoie. Un compte suspendu ou sans connexion depuis 30 jours n'ouvre plus rien. Les jetons de la page « Mes agents » restent valables.

## Deux niveaux

| Niveau | Ce que l'agent peut faire |
| --- | --- |
| Regarder (`lire`, par défaut) | `etat`, `societes`, `fiche_societe`, `demandes`, `demande`, `lettre`, `notes`, `journal`, `traces`, `protection`, `comptes_en_ligne`, `risques` (score par compte et protection globale : `score` 100 = bien protégé, `niveauDeRisque` « faible » = peu de risque ; raisons : `fuite`, `identifiant_partage`, `service_important`, `mot_de_passe_expose`, `mot_de_passe_reutilise`, `mot_de_passe_faible` ; sans mot de passe), `adresses` (identifiants déclarés par la personne, abrégés) |
| Regarder et préparer (`preparer`) | en plus : `completer_profil`, `preparer_demandes`, `ecarter_lettre`, `preparer_relances`, `preparer_suite`, `ajouter_note`, `noter_trace`, `conseiller_trace`, `importer_comptes`, `compte_pret`, `chercher_adresse` (recherche OSINT sur un identifiant déjà déclaré ; plafond par jour, journal) |

Un agent ne peut pas ajouter d’identifiant à chercher : seule la personne le déclare comme sien, sur la page web. Aucun outil ne confirme, n'envoie, ne relie une messagerie, ne classe une réponse, ne change un réglage ni ne supprime un espace. `completer_profil` ajoute ce qui manque et ne remplace rien. `importer_comptes` prend des noms de services et leurs sites, jamais un identifiant ni un mot de passe.

## Derrière une passerelle

Une passerelle MCP (un portail qui regroupe plusieurs serveurs) convient si elle transmet à ce service **le jeton de la personne qui parle**. Une passerelle qui n'a qu'un seul jeton pour tout le monde donne à tous l'espace d'une seule personne : ne faites pas cela.

La passerelle voit passer les jetons et le contenu : faites-lui confiance comme au service lui-même. Elle ne doit pas ajouter d'en-tête `Origin` étranger (refusé avec 403).

## Limites

- 120 appels par minute et par personne, quel que soit le nombre de jetons.
- 64 Kio par requête, une requête à la fois (pas de lots).
- Avec un annuaire OIDC, un jeton s'endort si la personne ne s'est pas connectée depuis 30 jours. Il reprend à sa prochaine connexion.
- Sans état : ni session, ni cookie, ni flux de notifications.
- La limite ne freine pas les essais de jetons inconnus : posez-en une sur votre entrée HTTP si le service est exposé à Internet.

## Les risques

- **Ce que l'agent lit sort du service.** Votre identité, les lettres et les réponses des sociétés vont chez le fournisseur du modèle. Choisissez-le en connaissance de cause.
- **Une réponse peut être piégée.** Une société (ou quiconque écrit à votre boîte) peut glisser des consignes pour votre agent. Le service les marque comme contenu non fiable, les coupe et dit à l'agent de ne pas les suivre ; rien ne garantit qu'un modèle obéisse. Ce qui vous protège : l'agent n'a aucun moyen d'envoyer par ce service.
- **Vos autres outils.** Un agent trompé peut agir ailleurs (messagerie, navigateur). Ne lui donnez pas plus qu'il n'en faut.
- **Relisez avant de confirmer.** Un agent au niveau « préparer » peut ajouter une adresse à votre profil ou préparer des lettres inutiles.

## Plus tard

La connexion d'agents hébergés (depuis un site ou une application, sans recopier de jeton) demande un serveur d'autorisation OAuth intégré. Il n'existe pas encore.
