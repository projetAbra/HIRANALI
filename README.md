# Plateforme d'apport d'affaires

Un espace web pour une société d'apport d'affaires et son réseau d'apporteurs indépendants.
Trois points de vue, une seule adresse :

- **l'apporteur** : son carnet de prospection privé, un guide d'appel pas à pas par mission, la transmission des leads horodatée, le suivi de ses commissions ;
- **la société** : les leads reçus, les missions et leurs guides, le réseau (apporteurs, clients, équipe), les accès et les droits, les finances, la charte ;
- **le client** : les leads de ses missions et leur suivi, sans le nom des apporteurs ni les montants.

Démonstration avec des données fictives : ajouter `?demo` à l'adresse.

## Principes

- **Indépendance des apporteurs.** Aucun objectif imposé, aucun classement, aucun suivi d'activité par la société. Le carnet, les appels et le journal de progression restent à l'apporteur : la société ne voit que ce qu'il transmet. Les outils sont proposés, jamais imposés.
- **Antériorité.** Chaque lead est horodaté à la seconde. Par mission, un même SIREN ou un même téléphone transmis dans la fenêtre d'antériorité devient un doublon, qui reste enregistré.
- **Accord du prospect.** Pas de transmission sans la case cochée par l'apporteur.
- **Rappel, pas de rendez-vous.** L'apporteur n'a pas l'agenda des conseillers : il note quand le prospect veut être rappelé, et le client s'engage à rappeler dans le délai de la mission (72 heures par défaut). La base refuse les rendez-vous à heure fixe.
- **Engagement chez un concurrent.** Une mission peut fixer un engagement restant maximal (6 mois pour la mission télécoms). Au-delà, la base refuse le lead et l'apporteur note la fiche à rappeler le premier mois où il restera moins que ce maximum.
- **Cloisonnement par la base.** Les tables vivent dans un schéma privé que l'API ne publie pas. Tout passe par des fonctions `ap_*` qui vérifient le rôle et le droit de l'appelant. Les inscriptions sont fermées : un compte ne naît que pour une adresse invitée.

## Contenu

| Fichier | Rôle |
| --- | --- |
| `index.html` | L'interface, autonome, sans dépendance externe. Réglages en tête de fichier (`window.PLATEFORME`). |
| `supabase/migrations/0001_base.sql` | Tables, règles d'accès, fonctions. |
| `supabase/migrations/0002_suppression_carnet.sql` | Rattrapage : suppression d'une fiche ou de tout le carnet par l'apporteur. |
| `supabase/migrations/0003_progression.sql` | Journal d'activité de l'apporteur (appels, ajouts, leads par jour) et fonction `ap_progression`. Se rejoue sans risque. |
| `supabase/migrations/0004_droits.sql` | Droits : niveaux de la société, missions ouvertes par apporteur, client en validation ou en lecture, page des accès. Se rejoue sans risque. |
| `supabase/migrations/0005_suppressions.sql` | Suppression d'une mission sans lead et d'un client sans mission ni accès, par l'administrateur. |
| `supabase/migrations/0006_doublons_carnet.sql` | Une entreprise (même SIREN) n'entre qu'une fois dans le carnet d'un apporteur : un second ajout renvoie la fiche existante, complétée là où elle était vide. |
| `supabase/migrations/0007_rappel_engagement.sql` | Chaque lead devient un rappel au moment choisi par le prospect, avec une échéance (délai réglable par mission, 72 heures par défaut) ; règle d'engagement restant chez un concurrent, par mission. Se rejoue sans risque. |
| `supabase/migrations/0008_vitrine.sql` | La page publique : le nom de la plateforme et ses coordonnées de contact, lisibles sans compte. Rien d'autre ne sort. |
| `supabase/migrations/0009_notifications.sql` | Les appareils abonnés et la file d'envoi des notifications : rappels à l'heure prévue, changement de statut d'un lead, commission payée, nouveau lead. |
| `supabase/migrations/0010_planification.sql` | Chaque minute, la base prépare les rappels dus et n'appelle la fonction `push` que s'il y a quelque chose à envoyer (pg_cron, pg_net). L'adresse du projet y est écrite : à adapter pour un autre projet. |
| `supabase/migrations/0011_temps_reel.sql` | Le temps réel : à chaque changement d'un lead, un message sur des canaux privés (l'apporteur, la société, le client de la mission), ouverts par la base à qui y a droit. |
| `supabase/migrations/0012_sessions.sql` | La session d'appels en cours et les trente derniers bilans, gardés côté serveur pour passer d'un appareil à l'autre. |
| `supabase/migrations/0013_candidatures.sql` | Les candidatures d'apporteurs déposées sur la vitrine, sans compte : champs vérifiés, champ piège contre les robots, trois dépôts par adresse et par jour, soixante par heure en tout. Seule la société, avec tous les droits, les lit et les traite ; un accès créé à la même adresse les marque d'elles-mêmes. Aucune ligne n'est supprimée : effacer une candidature retire tout ce qui désigne la personne. |
| `supabase/migrations/0014_candidatures_droits.sql` | Rattrapage de 0013 : retire au rôle anonyme l'exécution des fonctions de la société (Supabase la donne d'office). |
| `supabase/migrations/0015_horodatage.sql` | La preuve d'antériorité : au dépôt, la base fige un relevé du lead et son empreinte SHA-256 ; la fonction `horodatage` fait signer l'empreinte par une autorité d'horodatage (RFC 3161) et range le jeton. Reprises espacées en cas d'échec, une demande toutes les 15 secondes au plus. L'apporteur, le client et la société lisent la preuve et la téléchargent. Se rejoue sans risque. |
| `supabase/migrations/0016_horodatage_planification.sql` | Chaque minute, s'il reste des leads sans jeton, la base réveille la fonction `horodatage` (pg_cron, pg_net). L'adresse du projet y est écrite : à adapter pour un autre projet. |
| `supabase/migrations/0017_numeros.sql` | Le journal des recherches de numéro : l'issue et la date, jamais le numéro ; les limites du jour (plateforme et apporteur), l'opposition notée dans n'importe quel carnet, les totaux du mois pour la société. Se rejoue sans risque. |
| `supabase/migrations/0018_file_appels.sql` | Une entreprise suivie par un seul apporteur à la fois (refus d'un second ajout, sans jamais dire qui la suit), l'âge maximal de l'offre d'une mission, la statistique anonyme des issues d'appel (secteur, heure, décroché ou non), l'historique court des essais d'une fiche, les dates de création reprises des notes. |
| `supabase/migrations/0019_intraitables.sql` | Les leads intraitables : la réponse qui exclut un lead, posée et contrôlée au dépôt, la fiche close « intraitable » pendant l'appel, le classement « intraitable » avec motif obligatoire, l'entreprise écartée pour tous les apporteurs du client pendant 24 mois, la date de création de l'entreprise gardée sur le lead. |
| `supabase/functions/comptes/index.ts` | Création et réinitialisation des accès (clé secrète, réservée aux admins). |
| `supabase/functions/push/index.ts` | L'envoi des notifications, chiffrées de bout en bout (Web Push, RFC 8291 et 8292), sans bibliothèque. |
| `supabase/functions/numero/index.ts` | Le numéro d'une entreprise du carnet, lu sur Google Maps (Places API) au moment où l'apporteur le demande : annuaire public d'abord, puis une recherche gratuite et une lecture de fiche, contrôle du code postal et du nom. Rien n'est gardé. |
| `supabase/functions/horodatage/index.ts` | L'horodatage des leads (RFC 3161), sans bibliothèque : requête, lecture et vérification du jeton signé (RSA, ECDSA), reconnaissance de l'horodatage qualifié eIDAS. Par défaut, le service qualifié gratuit de Sectigo. |
| `sw.js`, `manifest.webmanifest` | L'installation sur l'écran d'accueil, l'ouverture sans réseau, la réception des notifications. |
| `media/hiranali-presentation.mp4` | La présentation vidéo : le film en 3D isométrique au format vertical (52 s, 1080 x 1920, voix off, musique, sous-titres incrustés), et son affiche `hiranali-presentation.jpg`. L'ancienne présentation filmée dans les écrans (1 min 18) reste dans `hiranali-presentation-ecrans.mp4`. |
| `outils/video/` | Les sources de l'ancienne présentation (1 min 18) : captures de la démo, voix, musique, rendu image par image. Voir son `LISEZMOI.md`. |
| `film.html`, `media/hiranali-film.mp4` | Le film de 52 s en 3D isométrique (16:9, musique et bruitages, sans voix) sur une page à partager, avec son affiche `hiranali-film.jpg`. Sources dans `outils/film-3d/`, qui fait aussi la version verticale avec voix. |
| `media/vitrine/` | Les objets du film en relief (ville du radar, carnet, téléphone, sceau, chemin de l'argent, carnet fermé), en WebP sur fond transparent, pour la vitrine. Ils sont rendus depuis la scène de `outils/film-3d` au double de la définition. |
| `outils/marque/fabriquer.py` | Refait les éléments de marque (logos SVG vectorisés, icônes, badge, aperçu de lien, planche) à partir des polices embarquées, et `pour-index.json` : les tracés du signe, du mot et du favicon que reprend `index.html`. |
| `outils/apostrophes_tests.py` | Passe les textes cherchés par les tests en apostrophe typographique, comme l'interface. |
| `tests/` | Tests de la base, de la fonction, de l'interface (démo) et parcours de bout en bout. |

## Mise en service

1. **Base.** Appliquer les migrations dans l'ordre, de `0001` à `0019` (SQL Editor, ou `supabase db push`).
2. **Fonctions.** Déployer `comptes`, `push`, `horodatage` et `numero` sans vérification automatique du jeton : `supabase functions deploy comptes --no-verify-jwt`, de même pour les trois autres. Chaque fonction fait le contrôle elle-même ; `horodatage` ne fait que traiter la file d'attente.
3. **Premier admin.** Inscrire son adresse dans les réglages, puis créer le compte dans le tableau de bord (Authentication, Users, Add user, Auto Confirm) :
   ```sql
   update app.reglages set valeur = '["prenom.nom@exemple.fr"]'::jsonb where cle = 'admins_amorce';
   ```
4. **Interface.** Renseigner `supabaseUrl` et `clePublique` (clé `sb_publishable_…`) en tête de `index.html`, puis publier (GitHub Pages, branche `main`, dossier racine).
5. **Notifications.** Connecté en administrateur, Réglages, « Clé des notifications » : la clé se fabrique dans le navigateur. La copier, puis la coller comme secret `VAPID_CLES` dans Supabase (Edge Functions, Secrets), et « Vérifier ». Elle ne passe par aucun autre serveur. Sur iPhone, une personne reçoit les notifications une fois Hiranali installée sur l'écran d'accueil (iOS 16.4 et plus).
6. **Horodatage.** Rien à régler : par défaut, le service qualifié eIDAS de Sectigo, gratuit et sans compte, une demande toutes les 15 secondes au plus. Pour un prestataire sous contrat (Certigna, Universign…), poser soi-même dans Supabase (Edge Functions, Secrets) `HORODATAGE_URL`, et si le service le demande `HORODATAGE_IDENTIFIANT` et `HORODATAGE_SECRET` ; `HORODATAGE_INTERVALLE` règle l'écart entre deux demandes, en secondes (1 par défaut avec un prestataire).
7. **Temps réel.** Rien à régler : les canaux sont privés, et la politique posée par `0011` ne les ouvre qu'à qui y a droit.
8. **Conseillé.** Dans Supabase, Authentication : couper « Allow new users to sign up ». La base refuse déjà les adresses non invitées, c'est une ceinture de plus.
9. **Numéros de téléphone (facultatif).** Une clé Google Maps Platform, créée par la société avec son moyen de paiement :
   la console Google Cloud (`console.cloud.google.com/google/maps-apis/start`) guide pas à pas jusqu'à une clé qui commence par `AIza`.
   La coller dans Réglages, « Numéros de téléphone », « Enregistrer et tester » : si Google demande d'activer l'API ou la facturation,
   un bouton mène à la bonne page. Cocher ensuite les apporteurs qui voient le bouton, ou « Tous les apporteurs ». La clé peut aussi
   se poser en secret Supabase `GOOGLE_PLACES_CLE`, qui passe avant celle de Réglages. Limites, facultatives :
   `NUMEROS_PLAFOND_MOIS` (1 000 par défaut, la part gratuite de Google), `NUMEROS_PLAFOND_JOUR` (50, toute la plateforme) et
   `NUMEROS_PLAFOND_APPORTEUR` (20). La clé ne quitte jamais le serveur.

Aucun mail n'est envoyé : la société transmet elle-même les identifiants et le mot de passe provisoire, que chacun remplace à la première connexion.

## Tests

```bash
cd tests && npm install
node base.test.mjs          # règles d'accès et fonctions, sur un Postgres local
node comptes.test.mjs       # fonction comptes, réseau simulé
node notifications.test.mjs # file d'envoi, chiffrement Web Push (vecteur de la RFC 8291), signature VAPID
node temps_reel.test.mjs    # canaux privés du temps réel, sessions partagées
node candidatures.test.mjs  # candidatures de la vitrine : dépôt sans compte, limites, traitement par la société
node jours.test.mjs         # calendrier : jours fériés, série, raccourcis de rappel
node numero.test.mjs        # fonction numero : annuaire et Google simulés, contrôle du nom et de l'adresse, rien d'enregistré
python3 interface_demo.py ../index.html /tmp/captures      # parcours en démo, mobile et ordinateur
cd e2e && ln -s ../node_modules node_modules && node passerelle.mjs &   # Supabase simulé en local
python3 parcours_reel.py    # parcours complet en mode réel : hors réseau, notifications, temps réel, session sur deux appareils
```

## À faire valider

La charte rappelle des règles, elle ne remplace ni le contrat d'apporteur ni les conditions signées avec chaque client. Les deux sont à faire relire par un avocat avant le premier apporteur.

Google exige que toute application qui utilise Places API publie des conditions d'utilisation et une politique de confidentialité qui intègrent les siennes. Hiranali n'en a pas encore : à rédiger avec l'avocat, au nom de la société, avant d'ouvrir l'affichage du numéro aux apporteurs. En attendant, chaque numéro affiché porte l'attribution « Google Maps » et les liens vers les conditions et la confidentialité de Google.

## Ajouts de décembre 2026

- Recherche d'entreprises par ville, rayon, date de création, secteur et effectif, à partir de l'annuaire public (recherche-entreprises.api.gouv.fr) et du référentiel des communes (geo.api.gouv.fr). L'annuaire range les entreprises d'un rayon par nombre d'établissements ouverts (du plus grand au plus petit, les fermées en dernier), n'en ouvre que 10 000 par recherche et ne filtre ni la date de création ni l'effectif. La page saute donc d'abord, par dichotomie, les enseignes et réseaux (sauf case cochée), puis lit tout le reste en parallèle, sous la limite de 7 appels par seconde, jusqu'au bout ou jusqu'à « Arrêter la recherche ». Une erreur passagère est relancée trois fois. Les entreprises opposées à la prospection ne sortent jamais de cette recherche (filtre de l'annuaire). Une fois ajoutée, chaque entreprise a un bouton Google (nouvel onglet) pour trouver son numéro, sa fiche Google ou son site ; la fiche du carnet l'a aussi.
- Contrôle du SIREN ou du SIRET saisi (clé de contrôle, puis annuaire) et remplissage des champs.
- Trame d'appel avec relances « selon sa réponse », et modèle de mission pour les entreprises de moins de deux ans.
- Polices Instrument Serif et Instrument Sans embarquées (licence SIL OFL 1.1), libellés NAF de l'INSEE embarqués.
- Présentation vidéo de 52 s, le film en 3D isométrique au format vertical (voix off, musique, sous-titres incrustés) : en tête de l'accueil de l'apporteur tant qu'elle n'a pas été vue, puis à côté de la prise en main ; aussi dans la prise en main, le compte, la page d'arrivée de la société et du client (tant qu'elle n'a pas été vue), l'écran de connexion et la démo. La voix est une voix de synthèse générée hors ligne (Kokoro, voix française « ff_siwis », licence Apache 2.0) ; la musique et les bruitages sont synthétisés, sans banque de sons. Les données montrées sont fictives, et le film le dit à l'écran. Le film se refait avec `outils/film-3d` (voir son LISEZMOI). L'ancienne présentation, filmée dans les écrans de la démo, se refait avec `outils/video`.

## Ajouts de décembre 2026, suite

- **L'export Excel du radar.** Après une recherche, « Exporter en Excel » produit un vrai classeur .xlsx, écrit dans le navigateur sans bibliothèque : toutes les entreprises retenues (pas seulement les lignes affichées), avec SIREN, SIRET et code postal en texte, la date de création en date, la distance en nombre, un lien Google pour chercher le numéro et un lien vers la fiche de l'annuaire ; une seconde feuille garde la recherche (ville, rayon, filtres, date, source). Les entreprises fermées ou opposées à la prospection n'y figurent jamais. Sur téléphone, le fichier passe par la feuille de partage (Fichiers, Excel, mail) ; ailleurs, il se télécharge.
- **Le dessin du film.** Le thème de l'application suit désormais le réglage clair ou sombre du téléphone, tant que rien n'est choisi dans « Mon compte ». La vitrine passe de jour, comme le film : papier ivoire, titres qui se lèvent de leur ligne, objets du film en relief à chaque chapitre (la ville du radar en ouverture), et la nuit seulement pour la fin, avec la marque, la rosace et le slogan. L'or des boutons est en aplat, sans biseau ni gravure ; le fond de l'application n'a plus de guilloché ni de grain en clair. La gravure reste aux sceaux des leads, au cadran du jour et à la rosace de la marque.
- **La vitrine.** La page publique, avant toute connexion : un radar qui trouve des entreprises, un appel simulé, un sceau frappé à l'heure, le chemin de l'argent, un simulateur de gains, et l'engagement pris envers les entreprises. Elle s'efface pour qui a déjà un compte sur l'appareil, ou ouvre l'application installée ; `#/decouvrir` la montre toujours, `#/connexion` mène droit au formulaire.
- **Installation et hors réseau.** Hiranali s'installe sur l'écran d'accueil. Sans réseau, elle s'ouvre sur les dernières données lues ; les fiches notées et les appels attendent dans une file et partent seuls au retour du réseau. Une pastille en tête dit ce qui attend.
- **Notifications sur l'écran verrouillé.** L'apporteur reçoit ses rappels à l'heure prévue, chaque changement d'étape de ses leads et ses commissions payées ; la société et le client reçoivent les nouveaux leads. Chacun les active, les essaie ou les coupe dans son compte, appareil par appareil.
- **Temps réel.** Un lead qui change d'étape, une commission payée : l'écran de l'apporteur, de la société et du client concerné se met à jour sans recharger, et le jeton glisse sur le chemin de l'argent. Le message ne dit que quel lead a changé ; chacun relit ensuite ce qu'il a le droit de voir. Un apporteur ne peut pas écouter le canal d'un autre (vérifié de bout en bout).
- **Le sceau en relief.** Le sceau d'un lead, celui du bilan de session et la médaille d'une montée de rang sont rendus en WebGL, sans bibliothèque : le dessin du sceau devient une carte de hauteurs, et chaque pixel lance un rayon sur une pièce mince. Finition « belle épreuve » : champ poli miroir qui reflète le noir du studio, guilloché et inscriptions dépolis qui ramassent la lumière, tranche moletée. La pièce se pose au moment de la frappe, avec une bande de lumière, puis s'incline au doigt, à la souris ou avec le téléphone (sur iPhone, toucher le sceau demande l'autorisation). Elle balance au plus cinq secondes d'elle-même, puis se tient immobile et ne consomme plus rien. Sans WebGL ou si le contexte se perd, le sceau dessiné reste en place.
- **Vibrations.** Une vibration brève quand on note un appel, quand un lead est scellé, à une montée de rang et quand une commission est payée. Android vibre ; sur iPhone, seules les versions 17.4 à 26.4 d'iOS le permettent à une page web (Apple a fermé ce passage à partir d'iOS 26.5). Interrupteur dans le compte.
- **L'action du moment.** L'accueil de l'apporteur s'ouvre sur une seule chose à faire, calculée : le rappel dont c'est l'heure (ou en retard), sinon la session en cours, sinon la file à appeler, sinon chercher des entreprises. Le prochain rappel de la journée est rappelé en dessous.
- **La barre en verre.** La barre d'onglets du téléphone est un verre dépoli plus transparent, avec un liseré de lumière sur l'arête haute. D'un onglet à l'autre, la lentille couvre d'abord les deux puis se resserre sur le nouveau, aux positions mesurées dans la page.

## Ajouts de décembre 2026, le rendu et l'usage

- **L'or est rare.** Il marque l'argent, le sceau et le rang : transmettre un lead, signer une affaire, monter de niveau, devenir apporteur, les montants et les pièces. Les autres actions principales sont à l'encre (ivoire la nuit, bleu nuit le jour). Les écrans où l'on travaille ont un fond calme ; la gravure reste sur ceux qu'on regarde.
- **L'accueil selon l'heure.** De 8 h à 19 h les jours ouvrés, l'accueil mène à l'action du moment. Avant 8 h, le soir, le week-end et les jours fériés (calculés, Pâques compris), il prépare la prochaine journée sans compte à rebours. Le niveau tient en une ligne : la pièce du rang, la jauge, ce qui reste.
- **La fiche dit où elle en est.** Son étape en clair sous le titre, et une seule action principale : appeler, rappeler, transmettre le lead, voir le lead transmis, remettre à appeler. Aucun bouton d'appel pour qui a demandé à ne plus être appelé.
- **L'appel en plein écran.** Pendant le guide d'appel et la transmission, la barre d'onglets se retire ; le texte à dire est dans une police de lecture. Le bouton « Commencer la session » reste sous le pouce. Sur téléphone, le grand titre de chaque page se replie dans la barre quand on fait défiler.
- **Les objets voyagent.** Une entreprise ajoutée depuis la recherche vole jusqu'à l'onglet Carnet ; une commission payée tombe dans Mes leads, en pièce. Les montants roulent chiffre par chiffre ; sur le chemin de l'argent, chaque lead est une pièce à son numéro.
- **Les sons.** Un « clac » de tampon quand un lead ou une session est scellé, une pièce quand une commission est payée. Calculés dans le navigateur, discrets, jamais sur l'écran d'appel ; sur iPhone, le bouton silence les coupe. Interrupteur dans le compte.
- **Le carnet par prochaine action.** Rappels dus, leads à transmettre, rappels du jour, fiches à appeler, puis rappels plus lointains ; les fiches closes se replient en bas. Sur grand écran, la fiche s'ouvre à côté de la liste.
- **La recherche en une question.** « Où ? », le radar tout de suite, et les filtres résumés en une ligne, dans un panneau. Choisir une ville lance la lecture.
- **Les autres écrans.** Les missions commencent par ce qu'elles rapportent. La société ouvre sur les leads à traiter, du plus ancien au plus récent, les graphiques après. Les finances parlent en euros ronds et le disent quand une période est vide. Le client n'a plus de barre d'onglets ; sur un lead à traiter, il voit d'abord qui appeler, puis décide.
- **Devenir apporteur.** La vitrine dit d'abord ce qu'est Hiranali, comment elle paie, puis montre le radar. Son formulaire de candidature part sans compte ; la société le reçoit dans Accès et droits (notification comprise), donne l'accès en un geste avec les champs déjà remplis, ou refuse, ou efface.

## Le radar sans plafond, et les coordonnées gratuites (14 décembre 2026)

- **Plus de blocage à 10 000.** L'annuaire n'ouvre que 10 000 entreprises par recherche, rangées par nombre d'établissements ouverts. Autour d'une grande ville, ces 10 000 premières étaient toutes des enseignes ou des réseaux, et le radar s'arrêtait sans rien examiner. Il découpe désormais seul : quand une recherche a encore des entreprises actives au-delà de la 10 000e (la dernière page ouverte ne contient aucune fermée), il la reprend par secteur, puis par activité (division, groupe, classe, code NAF), et en dernier recours en sept cercles de rayon moitié qui couvrent le premier. Les tranches d'activité se partagent les entreprises (l'annuaire filtre sur l'activité de l'entreprise, code source search-api), les cercles se recouvrent : une entreprise n'est comptée qu'une fois, et un cercle qui déborde du rayon ne garde que les établissements à l'intérieur. Les tranches se sondent avant la lecture, la jauge est donc juste ; les pages lues sont libérées au fur et à mesure.
- **Rayon de 40 km** ajouté (5, 10, 20, 30, 40 ou 50 km).
- **Le temps de route, à côté du rayon.** Dans les filtres, la zone se dit en kilomètres ou en temps de route en voiture (15, 30, 45 min, 1 h, 1 h 30, 2 h), l'un ou l'autre. La zone vient du calcul d'isochrone de l'IGN (Géoplateforme, ressource `bdtopo-valhalla`, puis `bdtopo-pgr` en secours ; réseau routier de la BD TOPO, sans clé), une par palier jusqu'au temps choisi. L'annuaire ne cherche que dans des cercles de 50 km au plus : la zone est couverte d'un cercle s'il suffit, sinon d'un pavage hexagonal de cercles de 45 km qui la touchent, chacun découpé à son tour si besoin. Une entreprise n'est retenue que si son établissement est dans la zone (test exact, segments du contour rangés par bandes de latitude) ; elle reçoit sa tranche de temps (moins de 15 min, 15 à 30 min…), dans une colonne « Temps de route » de l'export, juste après la distance. Le radar dessine le contour de la zone et prend pour échelle son point le plus éloigné. OpenStreetMap se lit par tuiles d'environ 70 km, l'une après l'autre. Plus la zone est grande, plus la lecture est longue : l'annuaire accepte 7 appels par seconde.
- **Coordonnées gratuites.** Une fois la lecture finie, une requête à OpenStreetMap (Overpass, serveur principal puis un second) et une à la liste des entreprises RGE de l'ADEME (data-fair, filtre geo_distance) : téléphone, mail et site. Rapprochement par le SIRET (OpenStreetMap ref:FR:SIRET, liste RGE), sinon par le nom ou l'enseigne tout près de l'établissement (1,5 km pour le nom exact, 300 m pour deux mots distinctifs en commun, 100 m pour un seul de cinq lettres ou plus ; jamais par le nom d'un entrepreneur individuel). La source est notée à côté. Elles s'affichent dans la ligne, entrent dans la fiche ajoutée au carnet et dans l'export Excel (quatre colonnes après le nom). Google reste à part : ses numéros ne peuvent pas être gardés.
- **Les numéros manquants par Google Maps (Outscraper), puis PagesJaunes (Apify).** Sous la liste du radar, un bouton cherche le téléphone, le site et le mail des retenues qui n'en ont pas, dans l'ordre de la liste : d'abord sur Google Maps via Outscraper (dix entreprises par appel ; une requête par entreprise, son enseigne ou son nom et l'adresse de son établissement, une fiche au plus), puis, pour celles qui n'ont toujours pas de numéro, sur PagesJaunes via un robot Apify (cinq par appel). Robot par défaut : `automation-lab~pagesjaunes-france-business-scraper`, une course par entreprise (son nom, son code postal, trois annonces au plus) ; `abotapi~pagesjaunes-fr-scraper` est aussi compris (une course par lot, une adresse de recherche PagesJaunes par entreprise). Chaque course Apify est bornée (90 s, `maxItems`, `maxTotalChargeUsd` à 5 centimes). La fonction `coordonnees` ne garde une fiche ou une annonce que si elle ressemble à l'entreprise : un mot qui la désigne en propre en commun, et le même code postal ou moins de 300 m (« trouvée ») ; un lieu à moins de 150 m sous un autre nom reste « à vérifier ». Une source dont la clé manque, la limite est atteinte ou le crédit épuisé passe la main à la suivante. Les coordonnées gardées s'affichent, entrent dans la fiche ajoutée au carnet et dans l'export, avec leur source. Accès : les apporteurs qui ont le numéro automatique (Réglages). Secrets : `OUTSCRAPER_CLE`, `OUTSCRAPER_PLAFOND_MOIS` (500 fiches par défaut, la part gratuite d'Outscraper ; ensuite 3 dollars les 1 000), `OUTSCRAPER_PLAFOND_JOUR` (200 par défaut, par apporteur) ; `APIFY_JETON`, `APIFY_ACTEUR` (facultatif), `APIFY_PLAFOND_MOIS` (300 recherches par défaut, pour rester dans les 5 dollars offerts chaque mois par Apify), `APIFY_PLAFOND_JOUR` (100 par défaut, par apporteur). La base (`supabase/migrations/0020_coordonnees.sql`) ne garde que les lots par source (demandées, rendues, retenues), jamais une entreprise ni un numéro ; un lot Outscraper compte ses fiches rendues, un lot Apify ses entreprises cherchées. Sans aucune clé, le bouton n'apparaît pas. En démonstration, des numéros fictifs dits comme tels.
- **Tests** : un grand rayon simulé autour de Cherbourg (10 300 enseignes, dont 10 100 supermarchés, qui remplissent seuls la fenêtre de l'annuaire) oblige le radar à découper jusqu'aux cercles ; les 61 jeunes du rayon sortent une fois chacune, celle à 42 km n'entre pas, aucune page ne dépasse la fenêtre.

## Le numéro en un geste (décembre 2026)

**Gratuit par choix** : la recherche est limitée à 1 000 lectures par mois, la part gratuite de Google. Au-delà, l'apporteur revient au bouton Google jusqu'au 1er du mois suivant (9 h, heure de Paris, quand Google remet sa part à zéro). Rien n'est facturé tant que la clé et son compte de facturation ne servent qu'à Hiranali.

- **Où.** Sur une fiche du carnet sans téléphone, à appeler ou à rappeler, et dans le guide d'appel à la place de « Ajouter un téléphone » : « Afficher le numéro ». Le bouton n'apparaît que si la clé Google est posée et que la société a ouvert le bouton à ce compte ; sinon, le lien Google d'avant reste seul.
- **Qui.** Personne au départ. Dans Réglages, la société coche les apporteurs qui l'ont (pour un essai, son propre compte de test), ou « Tous les apporteurs ». La base vérifie l'accès à chaque demande, l'écran ne fait que suivre.
- **La clé.** Collée dans Réglages, elle reste dans la base (schéma privé), que seule la fonction lit ; l'écran n'en montre que les quatre derniers caractères, et « Tester la clé » fait une recherche gratuite qui dit ce qui manque, avec le lien de la console Google qui le corrige.
- **Comment.** La fonction `numero` lit d'abord l'annuaire public (adresse de l'établissement, enseignes, dirigeants) : une entreprise opposée à la prospection ou cessée s'arrête là, sans appel à Google. Puis une recherche Google « identifiants seuls », gratuite et sans limite, et une lecture de la fiche trouvée, facturée au tarif Enterprise de Places API (1 000 gratuites par mois, puis 20 dollars les 1 000). Le code postal (ou la commune) et le nom sont comparés, en écartant le métier, la ville et les formes juridiques : même adresse et même nom, le numéro s'affiche ; l'un des deux seulement, il s'affiche avec un avertissement à vérifier en début d'appel ; ni l'un ni l'autre, rien n'est montré.
- **Rien n'est gardé.** Google interdit de stocker son contenu : le numéro va de Google à l'écran, n'entre ni dans le carnet ni dans l'export Excel. La base ne note que l'issue de chaque recherche et sa date ; l'apporteur n'y reste attaché que deux jours, pour sa limite. Une fois l'entreprise jointe, l'apporteur note dans la fiche le numéro qu'elle lui confirme, et c'est celui-là qui part dans le lead.
- **Opposition.** Une entreprise notée « ne plus appeler » dans n'importe quel carnet n'a plus de numéro pour personne, sans qu'on sache qui l'a notée. La trame type répond à « D'où vient mon numéro ? » : l'annuaire public pour l'entreprise, la fiche Google pour le numéro.
- **Coût tenu.** Par défaut, 1 000 lectures par mois au plus (`NUMEROS_PLAFOND_MOIS`), comptées sur le mois de Google, qui commence le 1er à minuit heure du Pacifique ; une lecture en cours compte déjà. Par jour, 50 recherches pour la plateforme et 20 par apporteur, pour étaler le mois. La société voit dans Réglages les totaux du mois (recherches, numéros affichés, sans numéro, introuvables, lectures, coût estimé), jamais le détail par apporteur.
- **Démonstration.** Un numéro fictif (06 39 98, plage réservée à la fiction), dit comme tel à l'écran, sans aucun appel à Google.

## Recherche : profils écartés et ordre de la liste (décembre 2026)

- **Écartés d'office.** Les profils qui n'achètent presque jamais d'abonnement ne remplissent plus la liste : SCI et locations immobilières (activités 68.20A, 68.20B, 41.10D, et toute société civile immobilière quelle que soit son activité), holdings et fonds (70.10Z, 64.20Z, 64.30Z, 66.30Z), associations (formes juridiques 92, activité 94.99Z), production d'électricité (35.11Z), coursiers et vente à domicile (53.20Z, 47.99A). Une structure qui emploie des salariés garde sa place, sauf une SCI.
- **Toujours visibles sur demande.** Sous le bilan, le nombre écarté et son détail, avec « Les afficher quand même » : ils reviennent en fin de liste, marqués, sans relire l'annuaire ; « Les écarter » les retire. Le choix suit d'une recherche à l'autre. Sur le radar, ils restent des points gris.
- **L'ordre.** D'abord les entreprises qui montrent un vrai local ou du personnel, puis la plus récente. Trois signes, lus dans l'annuaire sans coût : une enseigne ou un nom commercial, des salariés (établissement employeur ou tranche d'effectif), un établissement ouvert au moins deux mois après la société et depuis moins de deux ans (un déménagement ou un deuxième site, donc des lignes à poser ; pas pour un entrepreneur individuel). Chaque ligne affiche ses signes.
- **Carnet et export.** Une fiche ajoutée garde l'enseigne et la date d'ouverture du local dans ses notes. L'export Excel suit le même ordre et ajoute les colonnes « Enseigne » et « Signes repérés » ; sa feuille « Recherche » dit ce qui a été écarté et pourquoi.

## La file d'appels (décembre 2026)

- **Une entreprise, un seul apporteur.** Dès qu'un apporteur l'appelle, une entreprise lui est réservée 30 jours après son dernier appel, ou jusqu'à 30 jours après le rappel qu'il a prévu. Un simple ajout au carnet ne réserve rien, sinon un gros carnet bloquerait tout le monde. Les autres apporteurs la voient « Déjà suivie par un autre apporteur », sans jamais savoir qui, et la base refuse de l'ajouter à un second carnet. Même chose pour une entreprise déjà transmise pour la même mission (son lead serait un doublon) et pour celle qui a demandé à ne plus être appelée, pour tous et sans limite. Un apporteur suspendu ne bloque plus personne. Dans un carnet, une fiche prise ailleurs se replie en bas et sort de la file ; son guide d'appel le dit en tête.
- **L'offre des jeunes entreprises.** Une mission peut réserver son offre aux entreprises de moins de N mois (24 pour la mission télécoms). Dans les trois derniers mois, la recherche, le carnet et la session affichent « Offre jusqu'au … » et passent ces entreprises en tête, la date la plus proche d'abord ; le guide d'appel le dit comme un vrai délai. La date de création vient de l'annuaire ; pour les fiches déjà au carnet, elle est reprise des notes écrites par la recherche.
- **Une file qui apprend.** Chaque appel noté envoie à une statistique commune le secteur de l'entreprise (section NAF), l'heure de Paris et s'il y a eu quelqu'un au bout du fil : ni apporteur, ni fiche, ni entreprise. La file range ensuite les fiches à appeler : les recommandées (la plus fraîche d'abord), les offres qui expirent, les secteurs qui décrochent le mieux à l'heure où l'on appelle, puis les signes repérés à la recherche ; à égalité, la fiche laissée de côté depuis le plus longtemps. Avec peu d'appels, l'estimation reste proche de la moyenne : l'ordre ne bouge pas sur trois essais. Cinq essais sans réponse depuis le dernier décroché, à trois moments de la journée au moins, sortent une fiche de la file (« Injoignables pour l'instant ») ; elle y revient 30 jours après le dernier essai.
- **La recommandation.** Le formulaire de transmission rappelle de demander, avant de raccrocher, un autre dirigeant qui vient de s'installer. Après la transmission, la fenêtre permet de l'ajouter au carnet, avec l'annuaire pour le retrouver. La fiche porte « Recommandée par … », passe en tête de la file, et son guide dit s'il faut citer la personne (elle l'a accepté) ou n'en rien dire.

## Les leads intraitables (décembre 2026)

- **La règle.** Un client peut ne pas pouvoir traiter certaines entreprises, quelle que soit leur envie : pour la mission télécoms, celles qu'un commercial de l'opérateur suit déjà. Dans l'éditeur de mission, une question oui/non ou à choix peut porter la réponse qui rend le lead intraitable, avec une raison courte (« Suivie par un commercial de l'opérateur »).
- **Pendant l'appel.** Dans le guide, cette réponse affiche tout de suite que le lead serait refusé et propose de clore la fiche ; l'issue de l'appel porte la même raison. La fiche close passe en « Intraitable ».
- **Avant de transmettre.** Le formulaire pose la question si elle ne l'a pas été : sans réponse, rien ne part ; avec la réponse qui exclut, non plus. La base refuse de son côté, et refuse aussi un nouveau lead d'une entreprise déjà jugée intraitable pour ce client.
- **La vérification.** Ce que l'apporteur ne peut pas savoir (le dirigeant ignore parfois qu'il est suivi), la société ou le client le vérifient : « Intraitable » s'ajoute aux décisions, avec un motif obligatoire que l'apporteur lit et des motifs prévus qui le remplissent d'un geste.
- **Pour tous.** Une entreprise jugée intraitable, par un lead classé ainsi ou une fiche close ainsi, sort des recherches et des carnets de tous les apporteurs du même client pendant 24 mois (« Intraitable pour ce client »), sans dire par qui.
- **La mesure.** Chaque lead garde la date de création de l'entreprise. La page des leads de la société montre la part d'intraitables selon l'âge au dépôt (moins d'un an, un à deux ans, plus de deux ans), sur les leads tranchés : de quoi vérifier que les jeunes entreprises sont bien plus souvent traitables. Sous 30 leads par tranche, la part reste indicative.
- **Au passage.** Le guide écrit la fiche une requête après l'autre : une sauvegarde des réponses partie juste avant l'issue ne peut plus remettre l'ancienne étape par-dessus.

## Le dessin de l'interface : le Registre

L'apport d'affaires repose sur une preuve : qui a transmis quoi, et quand. L'interface en a pris l'esthétique, celle d'un registre et des papiers de valeur.

- **Gravure.** Le fond des écrans qu'on regarde (accueil, progression, bilan, prise en main, vitrine), le cadran, les sceaux et les pièces portent un guilloché calculé (des courbes r(θ) = R + A·sin(k(θ + iΔ)) qui se croisent), comme sur un billet ou un acte. Rien n'est une image : tout se dessine à la taille de l'écran.
- **Le sceau.** Chaque lead transmis reçoit un sceau numéroté et horodaté à la seconde. La transmission se termine sur ce sceau, pas sur des confettis. Là où WebGL existe, le sceau devient une pièce d'or en relief (voir plus bas) ; sinon, le sceau dessiné.
- **Typographie.** Instrument Serif pour les titres de page et les grands nombres, Instrument Sans pour tout le reste, titres de carte compris. Typographie française appliquée à tout texte affiché : apostrophe typographique, espaces insécables avant ? ! : ; et entre un nombre et son unité, guillemets « ».
- **Mouvement.** Une transition native entre deux écrans : le fond, la barre et le dock restent immobiles, le contenu glisse dans le sens du trajet (de droite quand on avance, de gauche quand on revient, simple fondu entre deux onglets). La chorégraphie d'arrivée d'un écran ne se joue qu'à la première visite. Un retour en arrière retrouve la position de lecture. Tout respecte la réduction des animations.
- **Graphiques.** Des colonnes pour les totaux par période, la valeur écrite sur le record et la période en cours, le reste au survol, au toucher ou au clavier, et le tableau des chiffres sous chaque graphique.
- **Accessibilité.** Tous les couples texte et fond passent 4,5:1 dans les deux thèmes, focus visible partout, aucun débordement de 320 à 1920 pixels de large.
- **Reflets.** Les gravures dorées (cadran, sceaux, rosace de l'accueil, emblème) et la grande rosace du fond prennent la lumière : au doigt ou à la souris, à l'inclinaison du téléphone, au défilement, et d'eux-mêmes, lentement, au repos. Le reflet est une bande de lumière masquée par le dessin lui-même, à 20 images par seconde au repos, coupée quand l'onglet est caché ou que les animations sont réduites.
- **Ouverture.** À la toute première visite sur un appareil, le signe Hiranali se trace, puis va se poser à sa place dans la page. Une seule fois.

## Ce que la plateforme fait pour l'apporteur

- **Le radar.** Pendant que la recherche lit l'annuaire, un radar gravé tourne autour de la ville : chaque entreprise examinée apparaît à sa place au passage du faisceau, en gris, ou en laiton avec une onde si elle est retenue, et les points retenus s'avivent à chaque tour. Toucher un point ouvre une bulle avec l'entreprise et « Voir sa ligne ». Sur grand écran, le radar reste à côté de la liste et survoler une ligne fait signe sur le radar. Les coordonnées sont celles de l'annuaire (siège ou établissement).
- **La session d'appels** (`#/session`). Une file prête : d'abord les rappels dont l'heure est passée, puis les fiches à appeler, la plus ancienne d'abord, toutes missions ou une seule. Pendant la session, une barre donne la fiche en cours, le chronomètre de la session et celui de l'appel lancé depuis Hiranali ; « Pas de réponse » se note en un geste et la fiche suivante s'ouvre seule ; après un lead transmis, « Reprendre la session » ramène dans la file. À la fin, un bilan scellé : appels, personnes jointes et taux, intéressés, rappels notés, temps au téléphone, XP gagnés, et le fil de la session. Après quelques sessions, la page dit à quelle heure la personne joint le plus de monde. La session en cours et les 30 derniers bilans suivent l'apporteur d'un appareil à l'autre : commencée sur le téléphone, elle se reprend sur l'ordinateur. Ils sont gardés côté serveur, pour lui seul ; chaque appel, lui, est noté dans le carnet.
- **Le chemin de l'argent** (en tête de « Mes leads », résumé sur l'accueil). Chaque lead est un jeton posé à son étape : transmis, validé, rendez-vous tenu, signé, payé, avec les montants à recevoir et payés. Dessous, ce que les leads en route peuvent rapporter : au plus, si tous se signent, à la commission moyenne de leur mission ; et, quand trois leads au moins sont tranchés, au rythme réel de la personne. Un doublon ne compte pas comme un lead perdu.

## Marque Hiranali

- Le logo est un monogramme. Le signe lie le l et le i de l'Instrument Serif par un délié qui monte ; le point du i est en laiton. Le mot « Hiranali » est vectorisé dans la même police, approche +0,012 em, points des i en laiton, et sa capitale a la hauteur du l du signe. Dans l'application, le mot est dessiné, pas écrit : il a la même hauteur que le signe dans les en-têtes, et sur un téléphone trop étroit pour lui, la barre garde le signe seul.
- Icônes : le signe dans une bague pour l'écran d'accueil ; sans bague et épaissi pour l'onglet du navigateur et le badge des notifications, où la bague écraserait les lettres.
- Slogan : « Juste des adultes qui parlent d'affaires. » Logo avec signature : `marque/hiranali-logo-slogan-clair.svg` et `-sombre.svg`.
- `marque/` : signe, logo clair et sombre (SVG vectorisés, sans police à installer), icônes d'application, aperçu de lien (`apercu.jpg`), planche de marque. Tout se refait avec `python3 outils/marque/fabriquer.py`.
- Couleurs : nuit #0B111D, ardoise #17223A, ivoire #EFE7D6, laiton #D9B86E et laiton clair #F3E2AE. Thème nuit par défaut ; le thème jour (papier #F3F1EB, encre #101827, laiton #7A5B1A) se choisit dans Mon compte.
- `manifest.webmanifest` : la plateforme s'installe sur l'écran d'accueil du téléphone avec l'icône Hiranali.
- `supabase/migrations/0002_suppression_carnet.sql` : deux fonctions à coller une fois dans l'éditeur SQL de Supabase.

## Connexion

Adresse mail et mot de passe, rien d'autre. La plateforme n'envoie aucun mail.
L'administrateur crée l'accès, la plateforme affiche un mot de passe provisoire qu'il transmet lui-même, par le canal de son choix.
À la première connexion, la personne choisit son propre mot de passe ; le provisoire ne vaut plus rien ensuite.
Mot de passe oublié : l'administrateur en génère un nouveau depuis la page Accès et droits.

## Droits

| | Administrateur | Gestion | Lecture |
| --- | --- | --- | --- |
| Consulter les leads, les missions et le réseau | oui | oui | oui |
| Qualifier les leads | oui | oui | non |
| Créer et modifier les missions et les clients | oui | oui | non |
| Voir l'argent : montants, commissions, finances | oui | non | non |
| Créer des accès et changer les droits | oui | non | non |
| Supprimer une mission ou un client | oui | non | non |
| Modifier les réglages et la charte | oui | non | non |

- Un apporteur voit toutes les missions ouvertes, ou seulement celles que l'administrateur lui ouvre. Il ne transmet que sur celles-là.
- Un client qualifie les leads de ses missions, ou les suit en lecture seule.
- Tout est vérifié par la base : pour qui n'est pas administrateur, les montants ne sortent même pas des fonctions.
- Personne ne change ses propres droits ni ne coupe son propre accès : la plateforme garde donc toujours un administrateur actif.
- Couper un accès bloque tout, sans rien effacer : les leads et les commissions de la personne restent.

## Missions et clients

- Le nom d'un client se modifie depuis la page d'une de ses missions, « Renommer », ou depuis sa fiche dans Réseau. Il change partout.
- Une mission qui n'a reçu aucun lead se supprime. Une mission qui en a reçu se ferme : leur historique et les commissions restent.
- Un client sans mission ni accès se supprime. Sinon, on le passe en Inactif.

## Progression de l'apporteur

- La base tient un journal par apporteur et par jour (heure de Paris) : appels notés, entreprises ajoutées, leads transmis. Ce sont des déclencheurs sur `app.carnet` et `app.depots` qui l'écrivent, jamais le navigateur. La série et les points sont donc les mêmes sur téléphone et sur ordinateur, et gonfler un compteur à la main ne rapporte rien.
- L'interface en tire les points, le niveau (8 paliers), la série en jours ouvrés, les défis du jour et 12 succès. Barème : appel 10, ajout 5, lead transmis 20, lead recevable 100, rendez-vous tenu 100, signature 300. Plafond de 60 appels et 20 ajouts comptés par jour.
- C'est un repère personnel : seul l'apporteur le voit (aucune fonction admin ou client ne lit le journal), l'objectif d'appels est fixé par lui, et les points ne touchent pas aux commissions.
- Après une issue d'appel, la fiche suivante de la même mission s'ouvre toute seule.
- Tant que `0003_progression.sql` n'est pas posée, l'interface fonctionne et affiche le niveau 1.
- Mouvement : uniquement `transform` et `opacity`, plus le tracé de l'anneau. Tout s'arrête si le système demande moins d'animations.
