# Les fiches par courtier

Chaque courtier a ses habitudes. Le service rassemble sur une page, « Comment s’y prendre », la démarche, ce qui peut coincer et la parade, avec les sources.

## D'où elles viennent

- **Les fiches livrées** avec le service (`service/src/famille/donnees/fiches.json`), écrites à partir de pages publiques : site officiel, autorité, presse, guides, forums. Chaque source porte la date de consultation. Les premières ont été réunies par la recherche web, souvent d'après l'extrait affiché et non la page entière : vérifiez avant d'agir.
- **Les parades** : une liste fixe de difficultés (pièce d'identité, formulaire imposé, silence, refus…), définie dans `service/src/famille/fiches.py`. Quand une réponse arrive, la parade correspondante s'affiche.
- **Les adresses postales** de la mise en demeure viennent de [Datenanfragen](https://github.com/datenanfragen/data), sous licence CC0, copiées le 29 décembre 2026. La page dit où les vérifier. Sans adresse connue, la lettre garde un blanc à compléter.

Ces fiches aident, elles ne sont pas un conseil juridique. Une page lue il y a longtemps a pu changer.

## Comment les agents apprennent

Un agent lit la fiche avant de préparer ou de répondre (`fiche_courtier`). Quand il constate quelque chose, il le note (`noter_obstacle`) : la société, la difficulté, une phrase de 300 caractères au plus et, s'il y en a une, une page publique. La personne peut faire de même sur la page.

Une note ne porte aucune donnée personnelle : le service refuse les adresses e-mail, les numéros, les liens dans le texte, les références de demande et les nom, prénom ou ville de la personne. Ce filtre ne voit pas tout (le nom d'un proche, par exemple) : relisez avant de partager.

Le texte d'une note vient souvent d'un e-mail de courtier. Les agents le reçoivent comme une donnée non fiable, jamais comme une consigne.

## Qui voit quoi

| Quoi | Qui le voit |
| --- | --- |
| Fiches livrées et parades | tout le monde |
| Vos notes | vous et vos agents |
| Une note que vous partagez | la famille, signée « un membre de la famille » |
| Les réponses reçues | vous et vos agents |

Vous seul partagez, reprenez le partage ou supprimez une note, dans le navigateur. Aucun agent ne le peut. Supprimer votre espace retire aussi vos notes partagées.

## Proposer une fiche au dépôt

Le dépôt est public : une fiche ne contient ni nom, ni adresse e-mail, ni échange recopié. Ajoutez une entrée dans `fiches.json` :

```json
{"nom": "Exemple", "domaines": ["example.com"],
 "demarche": ["Première étape, en 240 caractères au plus."],
 "obstacles": ["formulaire_oblige"],
 "remarque": "",
 "sources": [{"url": "https://example.com/aide", "genre": "officiel", "lu_le": "2026-12-29"}]}
```

`genre` vaut `officiel`, `presse`, `guide`, `forum` ou `autorite`. Puis lancez `python service/tests/tout.py` et proposez la modification.
