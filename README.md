# Plateforme d'apport d'affaires

Un espace web pour une société d'apport d'affaires et son réseau d'apporteurs indépendants.
Trois points de vue, une seule adresse :

- **l'apporteur** : son carnet de prospection privé, un guide d'appel pas à pas par mission, la transmission des leads horodatée, le suivi de ses commissions ;
- **la société** : les leads reçus, les missions et leurs guides, le réseau (apporteurs, clients, équipe), les finances, la charte ;
- **le client** : les leads de ses missions et leur suivi, sans le nom des apporteurs ni les montants.

Démonstration avec des données fictives : ajouter `?demo` à l'adresse.

## Principes

- **Indépendance des apporteurs.** Aucun objectif, aucun classement, aucun suivi d'activité. Le carnet et les appels restent à l'apporteur : la société ne voit que ce qu'il transmet. Les outils sont proposés, jamais imposés.
- **Antériorité.** Chaque lead est horodaté à la seconde. Par mission, un même SIREN ou un même téléphone transmis dans la fenêtre d'antériorité devient un doublon, qui reste enregistré.
- **Accord du prospect.** Pas de transmission sans la case cochée par l'apporteur.
- **Cloisonnement par la base.** Les tables vivent dans un schéma privé que l'API ne publie pas. Tout passe par des fonctions `ap_*` qui vérifient le rôle de l'appelant. Les inscriptions sont fermées : un compte ne naît que pour une adresse invitée.

## Contenu

| Fichier | Rôle |
| --- | --- |
| `index.html` | L'interface, autonome, sans dépendance externe. Réglages en tête de fichier (`window.PLATEFORME`). |
| `supabase/migrations/0001_base.sql` | Tables, règles d'accès, fonctions. |
| `supabase/migrations/0003_progression.sql` | Journal d'activité de l'apporteur (appels, ajouts, leads par jour) et fonction `ap_progression`. Se rejoue sans risque. |
| `supabase/functions/comptes/index.ts` | Création et réinitialisation des accès (clé secrète, réservée aux admins). |
| `tests/` | Tests de la base, de la fonction, de l'interface (démo) et parcours de bout en bout. |

## Mise en service

1. **Base.** Appliquer `supabase/migrations/0001_base.sql` (SQL Editor, ou `supabase db push`).
2. **Fonction.** Déployer `comptes` sans vérification automatique du jeton : `supabase functions deploy comptes --no-verify-jwt`. La fonction fait le contrôle elle-même.
3. **Premier admin.** Inscrire son adresse dans les réglages, puis créer le compte dans le tableau de bord (Authentication, Users, Add user, Auto Confirm) :
   ```sql
   update app.reglages set valeur = '["prenom.nom@exemple.fr"]'::jsonb where cle = 'admins_amorce';
   ```
4. **Interface.** Renseigner `supabaseUrl` et `clePublique` (clé `sb_publishable_…`) en tête de `index.html`, puis publier (GitHub Pages, branche `main`, dossier racine).
5. **Conseillé.** Dans Supabase, Authentication : couper « Allow new users to sign up ». La base refuse déjà les adresses non invitées, c'est une ceinture de plus.

Aucun mail n'est envoyé : la société transmet elle-même les identifiants et le mot de passe provisoire, que chacun remplace à la première connexion.

## Tests

```bash
cd tests && npm install
node base.test.mjs          # règles d'accès et fonctions, sur un Postgres local
node comptes.test.mjs       # fonction comptes, réseau simulé
python3 interface_demo.py ../index.html /tmp/captures      # parcours en démo, mobile et ordinateur
cd e2e && ln -s ../node_modules node_modules && node passerelle.mjs &   # Supabase simulé en local
python3 parcours_reel.py    # parcours complet en mode réel
```

## À faire valider

La charte rappelle des règles, elle ne remplace ni le contrat d'apporteur ni les conditions signées avec chaque client. Les deux sont à faire relire par un avocat avant le premier apporteur.

## Ajouts de décembre 2026

- Recherche d'entreprises par ville, rayon, date de création, secteur et effectif, à partir de l'annuaire public (recherche-entreprises.api.gouv.fr) et du référentiel des communes (geo.api.gouv.fr). L'annuaire ne filtre pas sur la date de création : la page lit les entreprises du rayon et garde celles qui correspondent. Les entreprises opposées à la prospection sont écartées.
- Contrôle du SIREN ou du SIRET saisi (clé de contrôle, puis annuaire) et remplissage des champs.
- Trame d'appel avec relances « selon sa réponse », et modèle de mission pour les entreprises de moins de deux ans.
- Police Inter Tight embarquée (licence SIL OFL 1.1), libellés NAF de l'INSEE embarqués.

## Marque Hiranali

- Slogan : « Juste des adultes qui parlent d'affaires. » Logo avec signature : `marque/hiranali-logo-slogan-clair.svg` et `-sombre.svg`.
- `marque/` : signe, logo clair et sombre (SVG), icônes d'application, aperçu de lien.
- Couleurs : nuit #06070B, surfaces #0E1016 et #151821, texte #F3F5F9, or #E3B341. Thème sombre par défaut ; le clair (fond #F2F4F8, cartes blanches) se choisit dans Mon compte. Or des graphiques : #BE8F24 en sombre, #B8860B en clair, vérifiés avec l'outil de contrôle des palettes. Tous les couples texte et fond passent 4,5:1.
- `manifest.webmanifest` : la plateforme s'installe sur l'écran d'accueil du téléphone avec l'icône Hiranali.
- `supabase/migrations/0002_suppression_carnet.sql` : deux fonctions à coller une fois dans l'éditeur SQL de Supabase.

## Connexion par code reçu par mail

L'écran de connexion demande l'adresse mail, puis le code à six chiffres reçu par mail. Le mot de passe reste possible en secours.
C'est le service d'authentification de Supabase qui envoie et vérifie les codes. Trois réglages, tous dans Supabase, Authentication :

1. Emails, SMTP Settings : activer le SMTP personnalisé. Avec une adresse Gmail : hôte `smtp.gmail.com`, port 465,
   utilisateur et expéditeur = l'adresse Gmail, mot de passe = un mot de passe d'application Google (validation en deux étapes requise).
2. Emails, Templates, « Magic link or OTP » : remplacer le contenu par `supabase/modeles/code-connexion.html`. Le mail ne contient alors qu'un code, sans lien.
3. Sign In / Providers, Email : ramener la durée de validité du code à 600 secondes (une heure par défaut).

Sans l'étape 1, Supabase n'envoie qu'aux membres de l'organisation : l'écran indique alors que l'envoi n'est pas activé et renvoie vers le mot de passe.
Aucun mail ne part vers une adresse qui n'a pas de compte.

## Progression de l'apporteur

- La base tient un journal par apporteur et par jour (heure de Paris) : appels notés, entreprises ajoutées, leads transmis. Ce sont des déclencheurs sur `app.carnet` et `app.depots` qui l'écrivent, jamais le navigateur. La série et les points sont donc les mêmes sur téléphone et sur ordinateur, et gonfler un compteur à la main ne rapporte rien.
- L'interface en tire les points, le niveau (8 paliers), la série en jours ouvrés, les défis du jour et 12 succès. Barème : appel 10, ajout 5, lead transmis 20, lead recevable 100, rendez-vous tenu 100, signature 300. Plafond de 60 appels et 20 ajouts comptés par jour.
- C'est un repère personnel : seul l'apporteur le voit (aucune fonction admin ou client ne lit le journal), l'objectif d'appels est fixé par lui, et les points ne touchent pas aux commissions.
- Après une issue d'appel, la fiche suivante de la même mission s'ouvre toute seule.
- Tant que `0003_progression.sql` n'est pas posée, l'interface fonctionne et affiche le niveau 1.
- Mouvement : uniquement `transform` et `opacity`, plus le tracé de l'anneau. Tout s'arrête si le système demande moins d'animations.
