# Riffmap

**A pocket songwriting studio.** Play it, build it, take it home.

👉 **Open the app: [datharniel.github.io/riffmap](https://datharniel.github.io/riffmap/)**

Free, runs in the browser, installs on your phone like an app, works offline. No account.

![Riffmap on a phone](preview.png)

For when the guitar and the piano are at home and the idea isn't. A companion to [Fretmap](https://github.com/Datharniel/fretmap) and [Earmap](https://github.com/Datharniel/eartraining).

## What it does

- **Play**: a touch guitar neck, bass and piano with the scale marked. Slide to glide, swipe to strum. Acoustic, clean, heavy and lead tones, down to drop B
- **Chords**: sections built from the chords in your key, suggested next moves, progression ideas, and backing patterns from ringing chords to gallops and chugs
- **Beat**: a step grid with starters, one or two bars
- **Record**: loop a section and layer takes, snapped or free; edit single notes; roll a random riff when stuck
- **Words**: lyrics per section
- **Export**: MIDI with a track per part, section markers and tempo; a WAV mix; a backup file of all your songs

## Development

No build step and no dependencies.

```sh
npm run serve   # http://localhost:8080
npm test        # Node 20+
npm run sw      # refresh the offline cache list before a release
```

`src/song.js` holds the song format and `compile()`, which playback, MIDI and WAV all read. `src/audio.js` is the sound. `src/app.js` is the interface. `src/theory` and `src/dsp.js` come from Earmap.

## Privacy

Songs stay in your browser. Nothing is sent anywhere.

## License

Made by Daniel Andrade ([Datharniel](https://github.com/Datharniel)). Free for personal and non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE).

That licence does not apply to the recordings in `sounds/`, which are by others and stay under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) ([credits](sounds/CREDITS.md)).

Required Notice: Copyright 2026 Daniel Andrade (Datharniel) (https://github.com/Datharniel/riffmap)
