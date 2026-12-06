# Le film de présentation

Le film est une page HTML rendue image par image : tout l'état d'une image se calcule depuis le temps `t`, sans transition CSS, ce qui donne un rendu exact et répétable. La bande-son est fabriquée à part, au même temps près.

Son dessin est celui de la plateforme : nuit, ivoire, laiton, une grande rosace guillochée qui tourne lentement et que la lumière traverse, Instrument Serif pour les titres, Instrument Sans pour le reste. Les écrans du téléphone sont ceux de la démo. Ce qui bouge vraiment dans la plateforme est filmé dans la plateforme :

- le radar de la recherche, horloge du navigateur en main (elle avance d'un trentième de seconde entre deux images) ;
- le chronomètre de la session d'appels, une image par demi-seconde ;
- le sceau d'un lead transmis, les jetons du chemin de l'argent et le bilan scellé de la session : les animations de la page sont arrêtées, puis avancées image par image.

## Refaire le film

Depuis ce dossier, avec Python 3, Playwright, Google Chrome, ffmpeg, NumPy, SciPy, Pillow et soundfile :

1. Extraire de `index.html` les polices embarquées en `instrument-sans.woff2` et `instrument-serif.woff2` (blocs `@font-face`, données base64).
2. `python3 app_du_film.py` : refait dans `/tmp/film-app` la page que le film montre. C'est la plateforme du 5 décembre 2026 (commit 201df55), sur laquelle le film a été tourné, en démo, avec le logo d'aujourd'hui (tracés de `outils/marque/pour-index.json`) : un nouveau logo ne demande pas de retourner le film.
3. `python3 captures.py` : ouvre cette démo (vendredi 4 décembre 2026, 16 h 31, horloge fixée), joue la recherche, la session d'appels, la transmission, la fin de session et les autres écrans, et range les captures dans `ecrans/` : contenu pleine page et barres fixes à part pour les pages, suites d'images pour ce qui bouge, position des éléments touchés ou entourés.
4. `python3 voix.py` : synthétise chaque réplique hors ligne avec Kokoro (paquet `kokoro-onnx`, fichiers `kokoro-v1.0.onnx` et `voices-v1.0.bin` publiés sur GitHub par thewh1teagle/kokoro-onnx, voix `ff_siwis`). Les mots anglais sont écrits comme ils se prononcent (« lide » pour lead, « Gougueule » pour Google) ; les sous-titres gardent l'orthographe normale.
5. `python3 construire.py '{"taux": "50 %"}'` : réduit les suites d'images à 780 pixels de large et rassemble positions, durées et chiffres du bilan dans `donnees.js`. Le taux est celui que montre le bilan capturé.
6. `python3 exporter_montage.py` puis `python3 audio.py` : la liste des voix et des bruitages est lue dans la page (les tintements du radar tombent sur les images où un point s'allume), puis la musique, les bruitages et la voix sont mixés dans `bande.wav`. La musique est en ré majeur, à 120 temps par minute jouée en demi-mesure : la mesure dure deux secondes et chaque coupe du film tombe sur une mesure. Piano feutré en arpèges, nappe, basse ronde, percussions discrètes, cloches pour la signature, la phrase d'« Encaisser » et la fin. Rien n'est tiré d'une banque de sons.
7. `python3 rendu.py` : rend les neuf scènes (30 images par seconde, 1080 x 1920), chacune encodée directement.
8. `python3 assembler.py` : met les scènes bout à bout, normalise le son à -14 LUFS (crête vraie -1,5 dB), produit la version 1080 p, la version web 720 p et l'affiche (la signature, à 6,6 s).

`essai_images.py 5.9,14.5,43.6` dessine quelques images à des instants donnés dans `/tmp`, pour vérifier avant un rendu complet.

## Changer une réplique

Modifier le texte dans `voix.py`, relancer les étapes 4 à 8. Si la réplique change de durée, vérifier que les gestes à l'écran tombent toujours sur les bons mots (les temps sont dans `film.html`, tableaux `VOIX`, `PLANS`, `TAPES`, `TRAITS`, `CARTES`).
