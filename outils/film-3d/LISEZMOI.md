# Le film de Hiranali en 3D isométrique

Film de 52 secondes au format 16:9, sans voix, avec de la musique et des bruitages. Il est publié sur `film.html`, à la racine du site.
Il dure 26 mesures à 120 temps par minute. Chaque coupe tombe sur un temps.

Les plans, dans l'ordre :

- **Le signe et le mot** sortent du papier.
- **La promesse** : « Trouver. Appeler. Transmettre. Encaisser. »
- **Le radar** balaie une ville isométrique.
- **La fiche** vole jusqu'au carnet.
- **La session d'appels** avec le guide.
- **Le sceau** frappe le formulaire de transmission.
- **Le chemin de l'argent**.
- **Le carnet se ferme**.
- **La fin, de nuit**, avec le slogan.

## Ce qu'il y a dans ce dossier

| Fichier | Rôle |
|---|---|
| `src/main.js` | La scène three.js et toute la chronologie GSAP : décors, caméra, lumières, textes. |
| `src/montage.js` | Les instants clés du film et la liste des bruitages, partagés entre l'image et le son. |
| `src/ville.js` | La ville du radar. Elle est tirée d'une graine fixe, donc identique à chaque rendu. |
| `src/textures.js` | Les textures dessinées à la main : fiche, écran du téléphone, formulaire, gravure des pièces, rosace. |
| `build.mjs` | Fabrique le projet HyperFrames, c'est-à-dire la page, le script groupé et les polices embarquées. Il écrit aussi `sons.json`. |
| `audio.py` | Synthétise la bande-son avec et sans musique. Rien ne vient d'une banque de sons. |
| `page-film.mjs` | Régénère `film.html`, la page publique du film. |
| `polices/` | Instrument Serif et Instrument Sans (licence SIL OFL), les mêmes que dans l'application. |

Le logo vient de `marque/hiranali-logo-sombre.svg`. Il est extrudé en relief tel quel.

## Refaire le film

Il faut Node 22, Python 3 avec numpy, scipy et soundfile, FFmpeg et Google Chrome.

```bash
cd outils/film-3d
npm install
node build.mjs projet
cd projet && npx hyperframes@0.10.15 render -o film.mp4 --quality delivery --quiet && cd ..
python3 audio.py
ffmpeg -i projet/film.mp4 -i bande-avec-musique.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -movflags +faststart -shortest Hiranali-film.mp4
```

Pour la version web publiée dans `media/hiranali-film.mp4`, on réencode en H.264 (CRF 21, preset slow) avec un son AAC à 160 kb/s. L'affiche `media/hiranali-film.jpg` est l'image à 49,2 s.

Le rendu dure environ 12 minutes sur deux cœurs, sans carte graphique. Il est déterministe : aucun tirage au hasard sans graine fixe, aucune horloge murale.

## Règles tenues

- Les données sont fictives (entreprises « Exemple », montants de démonstration). L'image le signale.
- Le film ne cite aucun client ni aucune marque réelle.
- Le texte est en français, avec la typographie française et sans tiret long.
- L'or est réservé à l'argent, au sceau, au rang, au point du logo et à « Devenir apporteur ».
