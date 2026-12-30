"""« Couper les fils » : les comptes d'une personne et l'identifiant que chacun partage (un « fil »).

Ni mot de passe ni identifiant : un compte est un nom de service, l'identifiant une étiquette d'une liste fermée."""

from __future__ import annotations

import re
import secrets
import time
import unicodedata
from typing import Any

from .dossier import Dossier
from .erreurs import Souci

PIVOTS = {'adresse': 'Mon adresse principale', 'adresse2': 'Une autre adresse', 'telephone': 'Mon numéro', 'pseudo': 'Mon pseudo habituel',
          'photo': 'Ma photo', 'nom': 'Mon nom affiché', 'naissance': 'Ma date de naissance'}
# dans l'ordre où on les propose : ce qu'il faut garder est expliqué d'abord, avant que quelqu'un le change par élan
SORTES = {'important': 'Banque, État, santé, travail, assurance', 'achats': 'Achats, abonnements', 'libre': 'Forum, jeu, réseau, lettre d’information'}
ETATS = {'a_changer': 'À changer', 'pret': 'Prêt', 'change': 'Changé', 'garde': 'Gardé'}
FILS_MAX, NOM_MAX, MOTIF_MAX = 200, 40, 200
# le kit de départ : ce que la personne fait une fois, chez elle ; seul le « fait » est gardé ici
KIT = {'service': 'Ouvrez votre service d’alias', 'alias': 'Créez trois alias', 'nom': 'Prenez un nom d’emprunt'}
ALIAS_DE_DEPART = ('achats', 'forums', 'newsletters')


def _nom(texte: str) -> str:
    nom = ' '.join(texte.split())
    # une adresse ou un numéro tapés ici par erreur ne doivent pas être gardés
    if not nom or len(nom) > NOM_MAX or not nom.isprintable() or '@' in nom or '://' in nom or len(re.findall(r'\d', nom)) > 5:
        raise Souci(f'Écrivez seulement le nom du service, en {NOM_MAX} caractères au plus : ni adresse, ni numéro, ni mot de passe.')
    return nom


def _lu(d: Dossier) -> dict[str, Any]:
    return d.reglage('pivots', {'dernier': 0, 'fils': {}})


def _fil(note: dict[str, Any], numero: int) -> dict[str, Any]:
    if str(numero) not in note['fils']:
        raise Souci('Ce compte n’est plus dans la liste.')
    return note['fils'][str(numero)]


def kit(d: Dossier) -> list[dict[str, Any]]:
    faites = d.reglage('kit', [])
    return [{'cle': cle, 'titre': titre, 'faite': cle in faites} for cle, titre in KIT.items()]


def cocher_kit(d: Dossier, etape: str, faite: bool) -> None:
    if etape not in KIT:
        raise Souci('Cette étape n’existe pas.')
    with d.ecriture():
        faites = set(d.reglage('kit', [])) - {etape}
        d.regler('kit', sorted(faites | {etape} if faite else faites))


def tableau(d: Dossier) -> dict[str, Any]:
    """Les fils par identifiant, et le seul compte à traiter maintenant."""
    fils = [{'id': int(n), 'conseil': None, 'prepare_par': '', **f} for n, f in _lu(d)['fils'].items()]
    fils.sort(key=lambda f: f['service'].lower())
    rang = list(SORTES)
    a_faire = sorted((f for f in fils if f['etat'] in ('a_changer', 'pret')), key=lambda f: (f['etat'] != 'pret', not f['conseil'], rang.index(f['sorte'])))
    groupes = [{'cle': cle, 'nom': nom, 'comptes': siens, 'relies': sum(f['etat'] != 'change' for f in siens)}
               for cle, nom in PIVOTS.items() if (siens := [f for f in fils if f['pivot'] == cle])]
    return {'propose': next(iter(a_faire), None), 'groupes': groupes, 'coupes': sum(f['etat'] == 'change' for f in fils),
            'a_couper': sum(f['etat'] != 'garde' for f in fils), 'total': len(fils), 'kit': kit(d)}


def ajouter(d: Dossier, service: str, pivot: str, sorte: str) -> str:
    service = _nom(service)
    if pivot not in PIVOTS or sorte not in SORTES:
        raise Souci('Choisissez ce que ce compte partage et sa sorte.')
    with d.ecriture():
        note = _lu(d)
        if len(note['fils']) >= FILS_MAX:
            raise Souci(f'La liste est pleine ({FILS_MAX} comptes).')
        if any(f['service'].lower() == service.lower() and f['pivot'] == pivot for f in note['fils'].values()):
            raise Souci('Ce fil est déjà dans la liste.')
        note['dernier'] += 1  # jamais réutilisé : un agent ne doit pas désigner un autre compte que celui qu'il a lu
        note['fils'][str(note['dernier'])] = {'service': service, 'pivot': pivot, 'sorte': sorte, 'etat': 'a_changer'}
        d.regler('pivots', note)
    return service


def marquer(d: Dossier, numero: int, etat: str) -> str:
    if etat not in ETATS:
        raise Souci('Choix inconnu.')
    with d.ecriture():
        note = _lu(d)
        fil = _fil(note, numero)
        fil.update(etat=etat, conseil=None, prepare_par='', quand=int(time.time()))
        d.regler('pivots', note)
    return str(fil['service'])


def retirer(d: Dossier, numero: int) -> None:
    with d.ecriture():
        note = _lu(d)
        _fil(note, numero)
        del note['fils'][str(numero)]
        d.regler('pivots', note)


def _pour_agent(note: dict[str, Any], numero: int) -> dict[str, Any]:
    fil = _fil(note, numero)
    if fil['sorte'] == 'important':
        raise Souci('Compte important : la personne garde sa vraie information. N’insistez pas.')
    if fil['etat'] != 'a_changer':
        raise Souci('Ce compte n’est plus à changer. N’insistez pas.')
    return fil


def conseiller(d: Dossier, numero: int, motif: str, agent: str) -> str:
    motif = ' '.join(motif.split())
    if not motif or len(motif) > MOTIF_MAX or re.search(r'://|www\.|@', motif):  # affiché à la personne : ni lien ni adresse soufflés par un agent
        raise Souci(f'Le motif tient en une phrase de {MOTIF_MAX} caractères au plus, sans lien ni adresse.')
    with d.ecriture():
        note = _lu(d)
        fil = _pour_agent(note, numero)
        fil['conseil'] = {'motif': motif, 'agent': agent}
        d.regler('pivots', note)
    return str(fil['service'])


def preparer(d: Dossier, numero: int, agent: str) -> str:
    with d.ecriture():
        note = _lu(d)
        fil = _pour_agent(note, numero)
        fil.update(etat='pret', prepare_par=agent)
        d.regler('pivots', note)
    return str(fil['service'])


# Noms d'emprunt : des choses et des bêtes, jamais un prénom ni un nom de famille. Adjectifs en -e, valables aux deux genres.
CHOSES = ('Arrosoir Artichaut Biscotte Boussole Bouilloire Cactus Cerf-volant Comète Coquillage Crayon Écureuil Fougère Galet Girouette Grenouille '
          'Hibou Igloo Kiosque Lanterne Lichen Loutre Mandoline Marmotte Moulinet Noisette Nuage Pamplemousse Parapluie Pingouin Pissenlit '
          'Sablier Tabouret Tambourin Théière Tisane Tortue Trottinette Volcan').split()
TEINTES = ('agile calme docile drôle humble insolite libre lunaire magique mauve moderne noble nomade orange paisible pâle polaire rapide sage '
           'sauvage solaire souple tiède timide tranquille turquoise vaste').split()


def pseudonymes(combien: int = 3) -> list[dict[str, str]]:
    def un() -> dict[str, str]:
        chose, teinte = secrets.choice(CHOSES), secrets.choice(TEINTES)
        compact = ''.join(c for c in unicodedata.normalize('NFKD', chose + teinte).lower() if c.isascii() and c.isalnum())
        return {'affiche': f'{chose} {teinte}', 'pseudo': f'{compact}{secrets.randbelow(900) + 100}'}
    return [un() for _ in range(combien)]
