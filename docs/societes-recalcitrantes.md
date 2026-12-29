# Face à une société récalcitrante

Écrit le 29 décembre 2026 à partir des sources citées, lues par la recherche web : la plupart des sites n’étaient pas joignables d’ici. Les pages de la CNIL sur la plainte et les sanctions ont ensuite été relues sur place. Ce guide n'est pas un conseil juridique.

La règle : rester simple, garder des traces, et passer vite à la CNIL. Le recommandé est une option, pas une étape obligatoire. Rien de ce qui suit ne part sans la personne.

## La marche à suivre

| Quand | Que faire | Dans le service | Coût |
| --- | --- | --- | --- |
| Jour 0 | demande par e-mail : accès, opposition, effacement | lettre à confirmer | 0 |
| Un mois sans réponse | une seule relance | automatique, peut se couper | 0 |
| Deux semaines plus tard, ou dès un refus | **plainte à la CNIL**, avec les échanges | texte prêt à déposer | 0 |
| Seulement si cela aide | mise en demeure en recommandé, quinze jours pour répondre | texte prêt à imprimer | quelques euros |
| Préjudice réel, ou enjeu important | association ou avocat, puis tribunal (articles 79, 80 et 82 du RGPD) | hors du service | variable |

La plainte ne demande qu'une chose : avoir écrit à la société et attendu un mois. La [CNIL](https://www.cnil.fr/fr/cnil-direct/question/adresser-une-reclamation-plainte-la-cnil-quelles-conditions-et-comment) demande de garder la preuve de la demande ; un e-mail en est une.

**Le recommandé sert surtout** quand la société dit n'avoir rien reçu, quand son adresse e-mail ne marche plus, ou avant un tribunal. Il prouve la date de réception. Il ne donne aucun droit de plus.

**Société déjà connue pour ne pas répondre.** Même premier e-mail, car il faut lui laisser son mois. Ensuite, inutile d'attendre l'effet d'une relance : le service conseille la plainte tout de suite. Il le fait pour les sociétés de `service/src/famille/donnees/sanctions.json` :

| Société | Sanction | Source |
| --- | --- | --- |
| Kaspr | CNIL, décembre 2024, 240 000 € | [CNIL](https://www.cnil.fr/en/data-scraping-kaspr-fined-eu240000) |
| Criteo | CNIL, juin 2023, 40 millions € ; confirmé en mars 2026 | [CNIL](https://www.cnil.fr/fr/les-sanctions-prononcees-par-la-cnil) ; [noyb](https://noyb.eu/en/conseil-detat-upholds-criteos-eu40m-gdpr-fine) pour la confirmation |
| Tagadamedia | CNIL, décembre 2023, 75 000 €, ramenés à 50 000 € | [CNIL](https://www.cnil.fr/fr/les-sanctions-prononcees-par-la-cnil) ; [Leto](https://www.leto.legal/guides/courtiers-de-donnees-data-brokers-rgpd) pour la réduction |
| Clearview AI | CNIL, octobre 2022, 20 millions € | [CNIL](https://www.cnil.fr/fr/les-sanctions-prononcees-par-la-cnil) |
| Solocal Marketing Services | CNIL, mai 2025, 900 000 € ; injonction close en septembre 2026 | [CNIL](https://www.cnil.fr/fr/sanction-de-900-000-euros-societe-solocal-marketing-services) |
| Caloga | CNIL, mai 2025, 80 000 € ; activité arrêtée en 2024 | [CNIL](https://www.cnil.fr/fr/sanction-de-80-000-euros-societe-caloga) |

La liste officielle de la CNIL ne nomme pas les sociétés : pour Criteo, Tagadamedia et Clearview, le nom vient de la date et du montant, recoupés avec les autres sources. Les deux dernières lignes n’ont pas de site connu avec certitude : elles sont notées, sans effet sur le conseil.

Une sanction passée ne dit pas que la société refusera votre demande.

**Société hors d'Europe qui ignore tout.** La plainte reste utile, mais l'exécution est incertaine : Clearview n'a pas obéi à la CNIL. Le plus efficace est alors de couper la visibilité : déréférencement auprès de Google et Bing, et demande à la source d'où viennent les données.

## Peut-on prouver l'effacement ?

Pas complètement. Le RGPD ne prévoit pas de « certificat d'effacement ». La société doit toutefois dire quelles mesures elle a prises (article 12), nommer les destinataires prévenus si on le demande (article 19), et pouvoir démontrer sa conformité (article 5).

Le service propose donc, **si la personne le veut** :

- après un « c'est fait », une lettre qui demande la date, les données effacées, les sauvegardes et les destinataires ;
- six mois plus tard, une nouvelle demande d'accès, préparée et à confirmer. « Nous n'avons rien sur vous » est le meilleur indice, et cela repère un fichier racheté entre-temps ;
- le radar, qui montre si une page est toujours là.

## Ce que font Incogni et DeleteMe

| | Incogni | DeleteMe | Ce service |
| --- | --- | --- | --- |
| Méthode | demandes automatiques en masse, avec une procuration | opérateurs et outils, avec une procuration | la personne écrit elle-même, après avoir relu |
| Nombre de sites | [plus de 420](https://blog.incogni.com/deloitte-independent-limited-assurance-report/) | variable selon les sources et la formule | une sélection prouvée pour la France, le reste à la demande |
| Nouveau tour | tous les 60 à 90 jours | tous les trois mois | tous les six mois |
| Suivi | tableau par courtier | rapport trimestriel | tableau, délais, relance, plainte |
| Preuve | [Deloitte](https://blog.incogni.com/deloitte-independent-limited-assurance-report/) a contrôlé l'envoi des demandes et les confirmations reçues, pas l'effacement chez les courtiers | un rapport de ce qui a été trouvé et retiré | demande de preuves et nouvelle vérification |

[Consumer Reports](https://innovation.consumerreports.org/new-report-data-defense-evaluating-people-search-site-removal-services/) a testé sept services en 2024 sur 13 sites américains. Les retraits faits à la main ont mieux marché : 70 % des fiches retirées en une semaine, contre 0 à 59 % pour les services payants. L'échantillon est petit (32 personnes) et Incogni n'apparaît pas dans ce que j'ai pu lire.

**Repris** : le nouveau tour régulier et le suivi par société. **Laissés** : la procuration, qui donne ses données à un intermédiaire de plus, et l'envoi à des centaines de sociétés qui ne connaissent peut-être pas la personne. Six mois plutôt que trois : une société peut refuser des demandes « excessives » car répétées (article 12, paragraphe 5).

## À décider

- **Envoyer le recommandé depuis le service ?** Possible par un prestataire, mais cela coûte à chaque lettre et lui donne nom et adresse. Non construit.
- **Passer à un nouveau tour tous les trois mois ?** Je conseille de garder six.
