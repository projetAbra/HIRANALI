"""Assemble les scènes, ajoute la bande-son normalisée (-14 LUFS, crête vraie -1,5 dB), puis fait la version web et l'affiche."""
import json, re, subprocess, pathlib
ICI = pathlib.Path("/home/claude/video"); SC = ICI / "scenes"; SORTIE = ICI / "sortie"; SORTIE.mkdir(exist_ok=True)
def ff(*a): subprocess.run(["ffmpeg", "-y", "-v", "error", *a], check=True)
scenes = sorted(SC.glob("s[0-9][0-9].mp4"))
assert len(scenes) == 9, scenes
(SC / "liste.txt").write_text("".join(f"file '{p.name}'\n" for p in scenes))
ff("-f", "concat", "-safe", "0", "-i", str(SC / "liste.txt"), "-c", "copy", str(SORTIE / "image.mp4"))
# Mesure puis normalisation en deux passes
mes = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(ICI / "bande.wav"), "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"], capture_output=True, text=True).stderr
m = json.loads(mes[mes.rindex("{"):mes.rindex("}") + 1])
filtre = (f"loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
          f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true,aresample=48000")
ff("-i", str(SORTIE / "image.mp4"), "-i", str(ICI / "bande.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-af", filtre,
   "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(SORTIE / "Hiranali-presentation-1080p.en-cours.mp4"))
(SORTIE / "Hiranali-presentation-1080p.en-cours.mp4").rename(SORTIE / "Hiranali-presentation-1080p.mp4")
ff("-i", str(SORTIE / "Hiranali-presentation-1080p.mp4"), "-vf", "scale=720:1280:flags=lanczos", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
   "-maxrate", "2500k", "-bufsize", "5000k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(SORTIE / "hiranali-presentation.en-cours.mp4"))
(SORTIE / "hiranali-presentation.en-cours.mp4").rename(SORTIE / "hiranali-presentation.mp4")
ff("-ss", "6.6", "-i", str(SORTIE / "Hiranali-presentation-1080p.mp4"), "-frames:v", "1", "-vf", "scale=720:1280:flags=lanczos", "-q:v", "4", str(SORTIE / "hiranali-presentation.jpg"))
for f in sorted(SORTIE.iterdir()): print(f"{f.name:40} {f.stat().st_size / 1e6:6.1f} Mo")
print("mesure avant normalisation :", m["input_i"], "LUFS, crête vraie", m["input_tp"], "dB")
