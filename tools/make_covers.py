#!/usr/bin/env python3
"""
Make one aligned vocal cover per racer from a single song, using free local tools.

  1. Demucs splits the song into vocals + instrumental.
  2. Applio (RVC) converts the SAME vocals file once per voice model, so every cover keeps the original timing.

Setup (once):
  pip install demucs                         # or use any vocal remover and pass --skip-separate
  Install Applio, and download RVC voice models into a folder like this:
      voices/Ruby.pth   voices/Ruby.index    (index file optional)
      voices/Azul/model.pth   voices/Azul/added.index
  The file or folder name becomes the racer name.

Run:
  python make_covers.py --song song.mp3 --voices voices --applio C:\\Applio --out covers
  # Applio ships its own Python; if the above fails use:  --applio-python C:\\Applio\\env\\python.exe

Then in Chorus Arcade: load covers/instrumental.wav as the song, click "Load voices" and pick the other files in covers/.
Applio's CLI flags change between versions: if it errors, run `python core.py infer -h` inside the Applio folder.
"""
import argparse, shutil, subprocess, sys, wave
from pathlib import Path


def find_models(root: Path):
    found = {}
    for p in sorted(root.iterdir()):
        if p.suffix == ".pth":
            idx = p.with_suffix(".index")
            found[p.stem] = (p, idx if idx.exists() else None)
        elif p.is_dir():
            pth = next(p.glob("*.pth"), None)
            if pth:
                idx = next(p.glob("*.index"), None)
                found[p.name] = (pth, idx)
    return found


def separate(song: Path, out: Path):
    vocals, inst = out / "vocals.wav", out / "instrumental.wav"
    if vocals.exists() and inst.exists():
        return vocals, inst
    stems = out / "_stems"
    subprocess.run([sys.executable, "-m", "demucs", "--two-stems=vocals", "-o", str(stems), str(song)], check=True)
    v = next(stems.rglob("vocals.wav"))
    n = next(stems.rglob("no_vocals.wav"))
    shutil.copy(v, vocals)
    shutil.copy(n, inst)
    return vocals, inst


def seconds(path: Path):
    try:
        with wave.open(str(path)) as w:
            return w.getnframes() / w.getframerate()
    except Exception:
        return None


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--song", required=True)
    a.add_argument("--voices", required=True, help="folder of RVC models")
    a.add_argument("--applio", required=True, help="Applio install folder")
    a.add_argument("--applio-python", default=sys.executable)
    a.add_argument("--out", default="covers")
    a.add_argument("--skip-separate", action="store_true", help="put vocals.wav and instrumental.wav in --out yourself")
    args = a.parse_args()

    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    if args.skip_separate:
        vocals, inst = out / "vocals.wav", out / "instrumental.wav"
        if not (vocals.exists() and inst.exists()):
            sys.exit("--skip-separate needs vocals.wav and instrumental.wav in the output folder")
    else:
        vocals, inst = separate(Path(args.song).resolve(), out)

    models = find_models(Path(args.voices))
    if not models:
        sys.exit("No .pth models found in the voices folder")
    base = seconds(vocals)
    for name, (pth, idx) in models.items():
        dest = out / f"{name}.wav"
        cmd = [args.applio_python, "core.py", "infer", "--input_path", str(vocals), "--output_path", str(dest), "--pth_path", str(pth.resolve())]
        if idx:
            cmd += ["--index_path", str(idx.resolve())]
        print(f"\n== {name} ==")
        r = subprocess.run(cmd, cwd=args.applio)
        if r.returncode != 0 or not dest.exists():
            print(f"!! {name} failed, skipping")
            continue
        d = seconds(dest)
        if base and d and abs(d - base) > 0.05:
            print(f"!! {name}.wav is {d:.2f}s but vocals are {base:.2f}s: it will drift against the song")
    print(f"\nDone. Load {inst.name} as the song and the other .wav files via 'Load voices'.")


if __name__ == "__main__":
    main()
