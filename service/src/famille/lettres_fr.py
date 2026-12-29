"""Les lettres en français. Elles ont la même signature que celles de fuck_data_brokers.templates, qu'elles remplacent
pour les sociétés francophones. Références : règlement (UE) 2016/679, articles 7, 12, 15, 17, 19, 21 et 77."""

from __future__ import annotations

import time
from typing import Any

from fuck_data_brokers import clock, laws, person, templates

MOIS = 'janvier février mars avril mai juin juillet août septembre octobre novembre décembre'.split()


def date(instant: float) -> str:
    t = time.gmtime(instant)
    return ('1er' if t.tm_mday == 1 else str(t.tm_mday)) + ' ' + MOIS[t.tm_mon - 1] + ' ' + str(t.tm_year)


def reperes(profil: dict[str, Any]) -> str:
    courriels = person.lookup_emails(profil)
    lignes = ['- Nom : ' + profil['name'], '- Adresse e-mail : ' + courriels[0]]
    if courriels[1:]:
        lignes.append('- Autres adresses e-mail : ' + ', '.join(courriels[1:]))
    if templates.where(profil):
        lignes.append('- Lieu : ' + templates.where(profil))
    return '\n'.join(lignes)


def notes(profil: dict[str, Any]) -> list[str]:
    dites = []
    if profil.get('own_domain'):
        dites.append('Je suis la seule personne à utiliser le domaine ' + profil['own_domain'] + '. Ma demande couvre donc toute adresse qui se termine par @' + profil['own_domain'] + '.')
    if profil.get('reply_only'):
        dites.append('J’écris depuis ' + profil['email'] + ', une adresse réservée à ces demandes. Merci de ne l’utiliser que pour me répondre et de ne pas l’ajouter à vos fichiers.')
    return dites


def premiere(profil: dict[str, Any], courtier: dict[str, Any], law: str, ref: str, everything: Any = None) -> tuple[str, str]:
    objet = (courtier.get('request_subject') or 'Demande d’accès, d’opposition et d’effacement (RGPD, articles 15, 17 et 21)') + ' [' + ref + ']'
    return objet, '\n\n'.join([
        'Madame, Monsieur,',
        'Je vous écris au sujet de mes propres données personnelles. J’exerce les droits que me donne le règlement (UE) 2016/679 (RGPD) auprès de votre société, ' + courtier['name'] + '.',
        'Accès (article 15). Merci de me dire si vous traitez des données qui me concernent. Si c’est le cas, merci de m’en envoyer une copie et de m’indiquer leur source, les finalités, la durée de conservation et le nom des destinataires à qui vous les avez transmises.',
        'Opposition (article 21). Je m’oppose à l’utilisation de mes données à des fins de prospection, y compris au profilage qui y est lié. Je m’oppose aussi à leur publication, à leur vente, à leur location et à leur transmission à des tiers : cette diffusion m’expose au démarchage et à l’usurpation d’identité. Si un traitement repose sur mon consentement, je le retire (article 7, paragraphe 3).',
        'Effacement (article 17). Une fois la copie envoyée, merci d’effacer mes données et d’en informer les destinataires (article 19). Vous pouvez garder le strict nécessaire pour ne plus me contacter ni me réinscrire. Merci de ne pas toucher aux données d’une personne qui porterait le même nom.',
        'Voici de quoi retrouver mes données. Ces informations servent uniquement à traiter cette demande :\n' + reperes(profil),
        *notes(profil),
        'L’article 12 vous donne un mois à compter de la réception pour me répondre par écrit. Si vous ne détenez rien sur moi, une phrase pour me le confirmer suffit. Si vous refusez une partie de la demande, merci de m’en donner le motif précis.',
        'Cordialement,\n' + profil['name'],
        'Référence : ' + ref,
    ])


# Espace témoin : rien n'existe sur cette adresse. La lettre demande seulement, sans rien affirmer, et ne porte pas le nom inventé.
def temoin(profil: dict[str, Any], courtier: dict[str, Any], ref: str) -> tuple[str, str]:
    return 'Demande d’accès (RGPD, article 15) [' + ref + ']', '\n\n'.join([
        'Madame, Monsieur,',
        'Détenez-vous des données liées à cette adresse e-mail : ' + profil['email'] + ' ? Si oui, lesquelles, et d’où viennent-elles ?',
        'C’est une demande d’accès (article 15 du RGPD). Merci de me répondre à cette adresse dans le délai d’un mois prévu par l’article 12, et de ne l’utiliser que pour me répondre.',
        'Cordialement',
        'Référence : ' + ref,
    ])


def temoin_en(profil: dict[str, Any], courtier: dict[str, Any], ref: str) -> tuple[str, str]:
    return 'Access request [' + ref + ']', '\n\n'.join([
        'Hello,',
        'Do you hold any data linked to this email address: ' + profil['email'] + '? If so, which data, and where does it come from?',
        'This is an access request under data protection law (Article 15 GDPR). Please reply to this address within one month, and use it only to reply.',
        'Kind regards',
        'Reference ' + ref + '.',
    ])


def formulaire_temoin(profil: dict[str, Any], ref: str) -> str:
    return ('Détenez-vous des données liées à cette adresse e-mail : ' + profil['email'] + ' ? Si oui, lesquelles, et d’où viennent-elles ? '
            'C’est une demande d’accès (article 15 du RGPD). Référence ' + ref + '.')


def _rappel(demande: dict[str, Any]) -> str:
    return 'ma demande du ' + date(demande['sent_at']) + ' (référence ' + demande['ref'] + ')'


def relance(profil: dict[str, Any], courtier: dict[str, Any], law: str, demande: dict[str, Any]) -> tuple[str, str]:
    jours = max(1, (clock.now() - demande['sent_at']) // clock.DAY)
    return 'Re: ' + demande['subject'], '\n\n'.join([
        'Madame, Monsieur,',
        'Je reviens vers vous au sujet de ' + _rappel(demande) + '. Je vous l’ai envoyée il y a ' + str(jours) + (' jours et je n’ai pas reçu de réponse.' if demande['state'] == 'sent' else ' jours et vous ne m’avez pas confirmé qu’elle a été traitée.'),
        'Le délai d’un mois prévu par l’article 12, paragraphe 3, du RGPD est écoulé. Merci de traiter la demande maintenant et de me confirmer ce qui a été fait et à quelle date, ou de m’indiquer le motif précis d’un refus.',
        'Sans réponse de votre part, je pourrai adresser une réclamation à l’autorité de protection des données, comme le prévoit l’article 77.',
        'Si vous ne détenez rien sur moi, une phrase pour me le confirmer suffit.',
        'Cordialement,\n' + profil['name'],
    ])


REPONSES = {
    'form_broken': 'Votre formulaire ou votre lien de vérification ne fonctionne pas. Merci de traiter ma demande par e-mail, ou de m’indiquer un autre moyen. Ma demande initiale reste valable.',
    'form_details': 'Vous me demandez des informations supplémentaires que je ne souhaite pas donner. Merci d’utiliser celles de ma demande initiale et celles que vous détenez déjà. S’il vous faut un autre moyen de vérification, merci d’en proposer un par e-mail et d’expliquer pourquoi il est nécessaire.',
    'use_form': 'Vous me renvoyez vers un formulaire. J’ai fait ma demande par écrit à l’adresse que vous publiez pour cela. Merci de la traiter avec les informations déjà fournies. Si vous refusez une demande par e-mail, merci de m’indiquer la règle sur laquelle vous vous appuyez.',
    'wants_id': 'Vous me demandez une pièce d’identité. L’article 12, paragraphe 6, du RGPD permet de demander des informations supplémentaires en cas de doute raisonnable sur l’identité, pas de façon systématique. Je ne souhaite pas transmettre ce document. Merci de vérifier ma demande avec les informations déjà fournies, ou de m’expliquer ce qui justifie votre doute. En attendant, merci d’appliquer dès maintenant mon opposition à la prospection et à la diffusion de mes données : elle ne révèle rien à personne.',
    'wants_details': 'Merci de traiter ma demande avec les informations fournies et celles que vous détenez déjà. S’il en manque une, merci de me dire laquelle et pourquoi elle est nécessaire. Si vous n’avez rien trouvé, une phrase pour me le confirmer suffit.',
    'refused': 'Vous refusez ma demande. L’opposition à la prospection (article 21, paragraphes 2 et 3, du RGPD) s’applique sans condition et sans motif : merci de l’appliquer au minimum. Pour le reste, merci de m’indiquer le motif précis du refus, comme l’exige l’article 12, paragraphe 4.',
}


def reponse(profil: dict[str, Any], courtier: dict[str, Any], law: str, demande: dict[str, Any], genre: str) -> tuple[str, str]:
    return 'Re: ' + demande['subject'], '\n\n'.join(['Madame, Monsieur,', 'Je vous réponds au sujet de ' + _rappel(demande) + '.', REPONSES[genre], 'Cordialement,\n' + profil['name']])


def _liste(adresses: list[str]) -> str:
    return adresses[0] if len(adresses) == 1 else ', '.join(adresses[:-1]) + ' et ' + adresses[-1]


def partielle(profil: dict[str, Any], courtier: dict[str, Any], demande: dict[str, Any], genre: str, manquantes: list[str]) -> tuple[str, str]:
    dit = 'l’avez traitée' if genre == 'done' else 'ne détenez rien'
    return 'Re: ' + demande['subject'], '\n\n'.join([
        'Madame, Monsieur,', 'Je vous réponds au sujet de ' + _rappel(demande) + '.',
        'Vous indiquez que vous ' + dit + ' pour une partie de mes adresses e-mail, mais pas pour : ' + _liste(manquantes) + '. Ma demande les couvre toutes. Merci de la compléter et de me le confirmer.',
        'Cordialement,\n' + profil['name']])


def chercher_encore(profil: dict[str, Any], courtier: dict[str, Any], demande: dict[str, Any], donnees: list[str]) -> tuple[str, str]:
    return 'Re: ' + demande['subject'], '\n\n'.join([
        'Madame, Monsieur,', 'Je vous réponds au sujet de ' + _rappel(demande) + '.',
        'Vous n’avez rien trouvé avec une adresse e-mail. Ma demande donnait aussi mon nom, ' + profil['name'] + ', et : ' + _liste(donnees) + '. Merci de chercher avec toutes ces informations. Si c’est déjà fait, une phrase pour me le confirmer suffit.',
        'Cordialement,\n' + profil['name']])


def dernier_avis(profil: dict[str, Any], courtier: dict[str, Any], law: str, demande: dict[str, Any]) -> tuple[str, str]:
    limite = date(clock.now() + laws.NOTICE_DAYS * clock.DAY)
    autorite = 'la CNIL' if law == 'fr_gdpr' else 'l’autorité de protection des données compétente'
    return 'Re: ' + demande['subject'], '\n\n'.join([
        'Madame, Monsieur,', 'Vous avez de nouveau refusé ' + _rappel(demande) + '.',
        'Je préfère régler cela directement avec vous. Merci de traiter la demande, ou de me proposer par e-mail un moyen de la vérifier, avant le ' + limite + '.',
        'Passé cette date, j’adresserai une réclamation à ' + autorite + ', avec ma demande et vos réponses.',
        'Si vous ne détenez rien sur moi, une phrase pour me le confirmer clôt cette demande.',
        'Cordialement,\n' + profil['name']])


def formulaire(profil: dict[str, Any], law: str, ref: str, cle: str = '') -> str:
    return ('J’exerce mes droits au titre du RGPD sur mes propres données : accès et copie (article 15), opposition à la prospection et à leur diffusion (article 21), '
            'puis effacement (article 17). Merci de me répondre sous un mois (article 12) et de ne pas toucher aux données d’une personne qui porterait le même nom. '
            'Référence ' + ref + '. ' + profil['name'])


def plainte(profil: dict[str, Any], courtier: dict[str, Any], demande: dict[str, Any], evenements: list[tuple[float, str]], sans_preuve: bool = False) -> str:
    """Le texte à coller dans le téléservice de la CNIL. La personne le relit et le dépose elle-même."""
    refus = demande['state'] in ('refused', 'id_wall')
    return '\n\n'.join([
        'Objet : plainte contre ' + courtier['name'] + ' pour non-respect de mes droits (RGPD, articles 12, 15, 17 et 21)',
        'Madame, Monsieur,',
        'J’ai exercé mes droits d’accès, d’opposition et d’effacement auprès de ' + courtier['name'] + (' (' + courtier['website'] + ')' if courtier.get('website') else '') + ', à l’adresse ' + (courtier.get('email') or courtier.get('rights_url') or 'indiquée sur son site') + '.',
        'Déroulé :\n' + '\n'.join('- ' + date(quand) + ' : ' + quoi for quand, quoi in sorted(evenements)),
        'La société dit avoir répondu à ma demande, mais elle n’a pas précisé les mesures prises (article 12, paragraphe 3) malgré une nouvelle demande écrite restée un mois sans réponse. Je ne peux donc pas savoir si mes données ont été effacées, ni si leurs destinataires ont été informés (article 19).' if sans_preuve else
        ('La société a refusé ma demande ou l’a soumise à une condition que je conteste.' if refus else 'À ce jour, la société n’a pas traité ma demande, alors que le délai d’un mois de l’article 12, paragraphe 3, est écoulé.'),
        'Je vous demande d’intervenir pour que mes droits soient respectés, conformément à l’article 77 du RGPD.',
        'Pièces à joindre : la demande initiale, les relances, toutes les réponses reçues et, s’il y en a un, l’avis de réception du courrier recommandé.',
        profil['name'] + '\n' + profil['email'],
    ])


def page(nom: str, url: str, montre: list[str]) -> str:
    """Pour un site qui n'est pas un courtier connu : la personne envoie elle-même ce texte au contact indiqué par le site."""
    return '\n\n'.join([
        'Objet : demande d’opposition et d’effacement (RGPD, articles 17 et 21)', 'Madame, Monsieur,',
        'Votre site publie des informations personnelles à mon sujet, à cette adresse :\n' + url + ('\n\nElles comprennent : ' + ', '.join(montre) + '.' if montre else ''),
        'Je m’oppose à cette publication (article 21), car elle permet à n’importe qui de me retrouver ou de me démarcher. Merci d’effacer ces informations (article 17) et de demander aux moteurs de recherche de mettre à jour leurs résultats.',
        'L’article 12 vous donne un mois pour me répondre. En cas de refus, merci de m’en donner le motif précis.', 'Cordialement,\n' + nom])


# Ce qui permet de croire à un effacement. Le RGPD ne donne pas droit à un « certificat » : on demande les faits.
PREUVES = [
    'la date de l’effacement et les catégories de données effacées ;',
    'les systèmes concernés, et la date à laquelle mes données auront aussi disparu des sauvegardes ;',
    'le nom des destinataires à qui mes données ont été transmises, et la date à laquelle vous les avez informés de l’effacement (article 19) ;',
    'la source de mes données, si vous ne me l’avez pas encore donnée (article 15) ;',
    'ce que vous gardez malgré tout, par exemple pour ne plus me contacter, avec la raison et la durée.']


def preuves(profil: dict[str, Any], courtier: dict[str, Any], demande: dict[str, Any]) -> tuple[str, str]:
    dit = {'no_record': 'ne rien détenir sur moi', 'suppressed': 'avoir enregistré mon opposition'}.get(demande['state'], 'avoir traité ma demande')
    points = PREUVES if demande['state'] != 'no_record' else ['les fichiers dans lesquels vous avez cherché, et les informations utilisées pour chercher ;', 'si vous avez détenu mes données par le passé, la date de leur effacement et le nom des destinataires (articles 15 et 19).']
    return 'Re: ' + demande['subject'], '\n\n'.join([
        'Madame, Monsieur,', 'Vous m’avez indiqué ' + dit + ', à la suite de ' + _rappel(demande) + '. Merci.',
        'L’article 12, paragraphe 3, du RGPD prévoit que vous m’informiez des mesures prises. Merci de me préciser par écrit, sous un mois :\n' + '\n'.join('- ' + p for p in points),
        'L’article 5, paragraphe 2, vous demande de pouvoir démontrer que vous respectez le règlement. Un extrait de votre registre des demandes, sans donnée sur d’autres personnes, me convient.',
        'Cordialement,\n' + profil['name']])


def preuves_en(profil: dict[str, Any], courtier: dict[str, Any], demande: dict[str, Any]) -> tuple[str, str]:
    return 'Re: ' + demande['subject'], '\n\n'.join([
        'Hello,', 'Thank you for your answer to my request of ' + clock.day(demande['sent_at']) + ' (reference ' + demande['ref'] + ').',
        'Article 12(3) of the GDPR requires you to tell me what action you took. Please confirm in writing, within one month:\n'
        '- the date of the erasure and the categories of data erased, or, if you found nothing, where and with which details you searched;\n'
        '- the systems concerned, and when my data will also be gone from your backups;\n'
        '- the names of the recipients my data was disclosed to, and when you told them about the erasure (Article 19);\n'
        '- anything you still keep, for example to avoid contacting me again, with the reason and for how long.',
        'Article 5(2) requires you to be able to demonstrate compliance. An extract of your request log, without anyone else\'s data, is fine.',
        'Kind regards,\n' + profil['name']])


def mise_en_demeure(profil: dict[str, Any], courtier: dict[str, Any], demande: dict[str, Any], evenements: list[tuple[float, str]], etat: str, siege: dict[str, Any] | None = None) -> str:
    """À imprimer et à poster en recommandé avec avis de réception. L'adresse postale n'est jamais devinée : sans source, la personne la complète."""
    reproche = {
        'preuves': 'Vous m’avez répondu, mais vous ne m’avez pas dit quelles mesures vous avez prises, malgré ma demande écrite.',
        'refus': 'Vous avez refusé ma demande, ou vous l’avez soumise à une condition que je conteste.',
        'silence': 'Le délai d’un mois prévu par l’article 12, paragraphe 3, est écoulé et ma demande n’a pas été traitée.'}[etat]
    return '\n\n'.join([
        profil['name'] + '\n[Votre adresse postale]', (siege['nom'] if siege else courtier['name']) + '\nÀ l’attention du délégué à la protection des données\n' + ('\n'.join(siege['lignes']) if siege else '[Adresse du siège]'),
        'Lettre recommandée avec avis de réception', '[Ville], le ' + date(clock.now()),
        'Objet : mise en demeure de respecter mes droits (RGPD, articles 12, 15, 17, 19 et 21)\nRéférence : ' + demande['ref'],
        'Madame, Monsieur,', 'J’ai exercé auprès de vous mes droits d’accès, d’opposition et d’effacement :\n' + '\n'.join('- ' + date(q) + ' : ' + quoi for q, quoi in sorted(evenements)),
        reproche, 'Mon adresse e-mail dans vos échanges : ' + profil['email'] + '.',
        'Je vous mets en demeure, sous quinze jours à compter de la réception de cette lettre, de traiter entièrement ma demande et de m’indiquer par écrit :\n' + '\n'.join('- ' + p for p in PREUVES),
        'Sans réponse complète dans ce délai, je saisirai ' + ('la CNIL' if demande['law'] == 'fr_gdpr' else 'l’autorité de protection des données') + ' (article 77) et je me réserve le droit d’agir en justice (articles 79 et 82).',
        'Pièces jointes : copie de ma demande et de nos échanges.', 'Cordialement,\n\n' + profil['name'] + '\n[Signature]'])
