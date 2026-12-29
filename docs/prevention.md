# Protéger la maison : prévenir plutôt que courir après

Recherche faite le 29 décembre 2026. Les gestes affichés par le service sont dans `service/src/famille/donnees/bouclier.json`.

Limite de cette recherche : seules les pages de la CNIL et quelques fichiers des dépôts (licences, journaux de version) ont été lus directement. Le reste vient d'extraits de recherche web ; les menus et les offres changent, à vérifier sur place.

## Les choix

| Geste | Avis | Pourquoi, et limite |
|---|---|---|
| Refuser les cookies, extension Consent-O-Matic (gratuite, MIT) | recommandé | Ne reconnaît qu'une partie des bannières. |
| uBlock Origin sur Firefox (GPL 3) | recommandé | Sur Chrome, il ne reste que la version allégée uBlock Origin Lite, moins efficace. |
| Firefox en protection stricte, Brave, Safari | recommandé | Un site peut se casser. |
| Mullvad Browser, LibreWolf | possible, pour avertis | Mullvad Browser 16 utilise Quad9, qui ne répond plus en France : à vérifier avant tout usage. |
| Identifiant publicitaire supprimé (Android), suivi refusé (iPhone) | recommandé | Ne supprime pas la publicité. |
| Réglages publicité et IA de Google, Meta, LinkedIn | recommandé | Menus instables ; Meta a annoncé en 2026 le retrait du réglage sur l'activité hors Meta. |
| Liste rouge, anti annuaire inversé, anti-prospection, 33700 | recommandé | Gratuit, chez l'opérateur. |
| Stop Pub, liste Robinson | recommandé | La liste Robinson ne couvre que certains expéditeurs. |
| Bloctel | disparu | Depuis le 11 août 2026, le démarchage téléphonique demande un accord préalable (sauf contrat en cours). |
| youronlinechoices | possible, peu utile | Refus mémorisé par cookies : à refaire quand on les efface (non vérifié ici). |
| Signal « Global Privacy Control » | possible, sans effet garanti | Voir plus bas. |
| Alias d'e-mail (SimpleLogin, addy.io, Firefox Relay, Apple avec iCloud+) | recommandé | Révèle qui a transmis l'adresse. Dépendance au service d'alias ; voir [les pivots](pivots.md). |
| DNS filtrant sur les appareils (AdGuard DNS, DNS4EU, NextDNS gratuit jusqu'à 300 000 requêtes par mois) | possible | Le fournisseur voit les sites demandés. |
| Quad9, Mullvad DNS | déconseillé en France | Quad9 ne répond plus aux Français depuis le 24 novembre 2026 ; Mullvad a fermé son DNS public le 2 novembre 2026. |
| DNS dans la box | possible | Freebox : oui (mode avancé, DHCP). Livebox, SFR Box, Bbox : généralement non, d'après des forums et guides, à vérifier sur sa box. |
| Pi-hole (6, EUPL) ou AdGuard Home (0.107.80, GPL 3) | possible, bricoleurs | 512 Mo de mémoire, 2 Go libres pour Pi-hole. Ne bloque pas les pubs servies par le site lui-même. |
| Donner moins, pseudonyme sur un site sans enjeu | recommandé | La CNIL le conseille. |
| AdNauseam, TrackMeNot (bruit automatique) | déconseillé | Voir plus bas. |
| Faux profils, fausse identité, fausses informations là où l'identité compte | déconseillé, jamais | Voir plus bas. |

Pour un Pi-hole : un seul service DNS déclaré (un second sert de porte dérobée), penser à l'IPv6 de la box, désigner qui dépanne, noter les anciens réglages.

## Le signal « Global Privacy Control »

Firefox et Brave savent l'envoyer. Il a une valeur légale dans certains États américains. En Europe, le règlement permet de s'opposer par un moyen automatisé (article 21, paragraphe 5), mais nous n'avons trouvé ni position de la CNIL ni décision disant que ce signal suffit. Un projet européen (« Digital Omnibus ») prévoit des signaux lisibles par machine ; il n'était pas adopté à notre connaissance.

## « Empoisonner » ses traces (leurres, OSINT poisoning)

Ce qui existe : alias, champs facultatifs vides, pseudonyme, fausse date de naissance sur un site sans enjeu, bruit publicitaire (AdNauseam), fausses recherches (TrackMeNot), faux profils.

Efficacité : aucune étude trouvée ne montre qu'un leurre appauvrit le dossier qu'un courtier tient sur quelqu'un. Pour les fausses recherches, une étude de 2010 montre qu'un classifieur sépare les vraies des fausses. Pour AdNauseam, un essai journalistique de 2021 montre que les clics sont bien comptés et facturés à des annonceurs : c'est le problème, pas une preuve de protection. L'extension a été retirée de la boutique de Chrome en 2017.

Risques :
- fausse déclaration là où l'identité est exigée (banque, État, assurance, travail, contrat, achat) ; en assurance, elle peut annuler le contrat ;
- conditions d'utilisation qui interdisent les fausses informations : compte fermé ;
- usurpation, punie par la loi (article 226-4-1 du code pénal), si le nom ou les éléments d'une vraie personne sont utilisés ;
- clics publicitaires sans intérêt réel, assimilables à de la fraude au clic ;
- dossier plus riche au lieu de plus pauvre, et homonymes gênés ;
- nos propres demandes de retrait brouillées : un courtier qui tient une fausse information ne vous retrouve pas, ou répond « rien » à côté.

Conclusion : on recommande de **donner moins** et d'utiliser **une adresse par site**. Un pseudonyme suffit sur un site sans enjeu. On laisse le reste. Le service ne fabrique et ne publie aucun faux contenu.

## Règle pour le service

L'agent peut proposer un geste de la liste avec un motif court (`proposer_protection`). Seule la personne coche « C'est posé » ou « Pas pour moi ». Un geste écarté n'est plus proposé.

## Sources

Consultées le 29 décembre 2026. La date entre parenthèses est celle de la publication quand elle est connue.

- CNIL : [listes d'opposition](https://www.cnil.fr/fr/les-listes-dopposition) (12 août 2026), [démarchage téléphonique](https://www.cnil.fr/fr/prospection-commerciale-par-telephone-hors-automate-dappel-quelles-sont-les-regles) (10 juin 2026), [navigateur](https://www.cnil.fr/fr/cookies-et-autres-traceurs/comment-se-proteger/maitriser-votre-navigateur) (2020), [4 réflexes](https://www.cnil.fr/fr/4-reflexes-pour-mieux-proteger-votre-identite-en-ligne) (2017).
- [Stop Pub, ministère de la Transition écologique](https://www.ecologie.gouv.fr/politiques-publiques/stop-pub) (mars 2026).
- [Consent-O-Matic](https://github.com/cavi-au/Consent-O-Matic), [uBlock Origin](https://github.com/gorhill/uBlock), [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home), [AdGuard Home](https://github.com/AdguardTeam/AdGuardHome), [Pi-hole](https://docs.pi-hole.net/main/prerequisites/).
- [Retrait de l'ancien uBlock de Chrome](https://adguard.com/en/blog/ublock-origin-disabled-chrome.html) (2026), [identifiant publicitaire, EFF](https://www.eff.org/deeplinks/2022/05/how-disable-ad-id-tracking-ios-and-android-and-why-you-should-do-it-now) (2022), [réglage Meta retiré](https://about.fb.com/news/2026/06/better-personalization-and-changes-to-controls-for-your-activity-from-other-businesses/) (juin 2026).
- [Quad9 quitte la France](https://quad9.net/news/blog/au-revoir-france/) (2026), [analyse EFF](https://www.eff.org/deeplinks/2026/10/french-courts-site-blocking-orders-drive-quad9-out-france) (octobre 2026), [Mullvad ferme son DNS](https://mullvad.net/en/blog/2026/9/3/shutting-down-our-public-encrypted-dns-servers-and-sponsoring-quad9-instead) (3 septembre 2026).
- [AdGuard DNS](https://adguard-dns.io/en/public-dns.html), [DNS4EU](https://joindns4.eu/for-public), [limite NextDNS](https://help.nextdns.io/t/p8hmvaw/what-happens-after-300k-queries), [DNS des Freebox](https://www.choisir.com/box-internet/articles/189381/changer-les-dns-des-differentes-freebox), [Bbox](https://www.bbox-mag.fr/box/changer-dns-bbox/46608429), [Livebox (forum Orange)](https://communaute.orange.fr/t5/Livebox/Changer-DNS-DHCP/td-p/2725837).
- [Projet européen sur les signaux de refus](https://iapp.org/news/a/can-we-solve-the-cookie-banner-problem-in-the-eu-).
- Leurres : [Peddinti et Saxena, TrackMeNot](https://www.freehaven.net/anonbib/papers/pets2010/p2-peddinti.pdf) (2010), [MIT Technology Review, AdNauseam](https://www.technologyreview.com/2021/01/06/1015784/adsense-google-surveillance-adnauseam-obfuscation/) (2021), [retrait de Chrome](https://www.theregister.com/2017/01/05/adnauseam_expelled_from_chrome_web_store/) (2017), [usurpation d'identité](https://www.village-justice.com/articles/Delit-usurpation-identite,18790.html).

La règle sur la nullité d'un contrat d'assurance (code des assurances, article L. 113-8) et les conditions d'utilisation des sites sont rappelées sans avoir été relues ici.
