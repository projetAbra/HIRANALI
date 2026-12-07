# Le film de Hiranali en 3D isométrique

Film de 52 secondes au format 16:9, sans voix, avec de la musique et des bruitages. Il est publié sur `film.html`, à la racine du site.
Une version verticale (9:16) avec voix off et sous-titres sert de présentation dans l'application et sur TikTok ou les Reels : voir plus bas.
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
| `audio.py` | Synthétise la bande-son avec et sans musique, et le mixage de la version verticale sous la voix. Rien ne vient d'une banque de sons. |
| `voix.py` | Le texte de la voix off, sa synthèse et le découpage des sous-titres de la version verticale. |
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

## La version verticale, avec voix

Même chronologie, recadrée en 1080 x 1920 : les titres passent au-dessus et au-dessous de la scène, la caméra recule et se décale à chaque plan. Une voix off explique chaque étape et des sous-titres l'accompagnent.

La voix est une voix de synthèse générée hors ligne avec Kokoro (voix française « ff_siwis », licence Apache 2.0). Il faut le paquet Python `kokoro-onnx` et ses deux fichiers de modèle, `kokoro-v1.0.onnx` et `voices-v1.0.bin`, publiés sur GitHub par thewh1teagle/kokoro-onnx. `MODELES_VOIX` donne le dossier qui les contient.

```bash
MODELES_VOIX=/chemin/des/modeles python3 voix.py
node build.mjs projet-vertical vertical
cd projet-vertical && npx hyperframes@0.10.15 render -o film.mp4 --quality delivery --quiet && cd ..
python3 audio.py vertical
ffmpeg -i projet-vertical/film.mp4 -i bande-verticale.wav -map 0:v -map 1:a -c:v copy -af volume=-1.5dB -c:a aac -b:a 256k -ar 48000 -movflags +faststart -shortest Hiranali-vertical.mp4
```

- `voix.py` écrit `voix/*.wav` et `voix.json` (répliques, instants, sous-titres). « Lead » y est écrit « lide » pour que la voix le prononce comme en anglais.
- Les sous-titres tiennent sur une ligne de 40 signes au plus. Ils sont coupés de préférence après une ponctuation, jamais après un article ou une préposition, sans mot orphelin.
- Au mixage, la voix passe environ 9 dB au-dessus de la musique. Le fichier final mesure environ -14 LUFS, avec une crête vraie vers -1,9 dB.
- La version de l'application, `media/hiranali-presentation.mp4`, est réencodée en H.264 (CRF 24, preset slow, 3,5 Mb/s au plus) avec un son AAC à 128 kb/s. Son affiche, `media/hiranali-presentation.jpg`, est l'image à 51,5 s.
- Sur TikTok, la voix étant synthétique et réaliste, la vidéo se publie avec l'étiquette de contenu généré par l'IA.

## Règles tenues

- Les données sont fictives (entreprises « Exemple », montants de démonstration). L'image le signale.
- Le film ne cite aucun client ni aucune marque réelle.
- Le texte est en français, avec la typographie française et sans tiret long.
- L'or est réservé à l'argent, au sceau, au rang, au point du logo et à « Devenir apporteur ».
