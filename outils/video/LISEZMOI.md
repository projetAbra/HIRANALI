# Le film de présentation

Le film est une page HTML rendue image par image : tout l'état d'une image se calcule depuis le temps `t`, sans transition CSS, ce qui donne un rendu exact et répétable. La bande-son est fabriquée à part, au même temps près.

## Refaire le film

Depuis ce dossier, avec Python 3, Playwright, Google Chrome et ffmpeg :

1. `python3 captures.py` : ouvre la démo de `index.html`, capture chaque écran utile (contenu pleine page, barres fixes à part) et note la position des éléments touchés ou entourés dans le film.
2. `python3 voix.py` : synthétise chaque réplique hors ligne avec Kokoro (paquet `kokoro-onnx`, fichiers `kokoro-v1.0.onnx` et `voices-v1.0.bin` publiés sur GitHub par thewh1teagle/kokoro-onnx, voix `ff_siwis`). Les mots anglais sont écrits comme ils se prononcent (« lide » pour lead, « Gougueule » pour Google) ; les sous-titres gardent l'orthographe normale.
3. `python3 construire.py` : rassemble positions et durées dans `donnees.js`. Il faut aussi extraire la police Inter Tight de `index.html` en `inter-tight.woff2`.
4. `python3 exporter_montage.py` puis `python3 audio.py` : la liste des voix et des bruitages est lue dans la page, puis la musique (120 temps par minute, la mineur), les bruitages et la voix sont mixés dans `bande.wav`.
5. `python3 rendu.py` : rend les neuf scènes (30 images par seconde, 1080 x 1920), chacune encodée directement.
6. `python3 assembler.py` : met les scènes bout à bout, normalise le son à -14 LUFS (crête vraie -1,5 dB), produit la version 1080 p, la version web 720 p et l'affiche.

`essai_images.py 1.0,8.5,42.9` dessine quelques images à des instants donnés, pour vérifier avant un rendu complet.

## Changer une réplique

Modifier le texte dans `voix.py`, relancer les étapes 2 à 6. Si la réplique change de durée, vérifier que les gestes à l'écran tombent toujours sur les bons mots (les temps sont dans `film.html`, tableaux `VOIX`, `PLANS`, `TAPES`, `HALOS`, `CARTES`).
