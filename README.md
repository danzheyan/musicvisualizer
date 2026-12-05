# Pulse

A music visualizer for the browser, built for phones first. Search for a song, tap it, and the visuals react to it. No sign-in, mic or uploads needed.

**Styles:** Bars, Radial, Waveform, Particles, Tunnel. Tap the style name, swipe sideways on the visuals, or press ← / →.
The colors follow each track's album art.

## Sound sources

Tap the source name in the top-right corner to switch.

- **Song search** (default): search any song or artist.
  - **Popular songs** play as 30-second previews from Apple Music (iTunes Search API).
  - **Full songs** come from [Audius](https://audius.co), a free catalog of independent artists. You can also browse it by genre.
  Both play inside the page, so the visuals react to the exact audio. Full-length mainstream songs aren't possible here, because Spotify, Apple Music and YouTube encrypt their full tracks. Use the microphone for those.
- **Microphone**: for Spotify, YouTube or anything else playing nearby. Spotify and YouTube don't let websites read their audio, so this is the way to visualize them.
- **Browser tab** (desktop Chrome/Edge): pick a YouTube or Spotify Web Player tab and turn on "Share tab audio".
- **Song on this device**: an MP3, M4A or WAV file.

## Deploy to GitHub Pages

1. Create a repo (for example `music-visualizer`) and upload everything in this folder to the root, including `.nojekyll` and the `fonts` folder.
2. In the repo, go to **Settings → Pages**. Choose **Deploy from a branch**, then `main` and `/ (root)`, and save.
3. About a minute later the site is live at `https://<you>.github.io/music-visualizer/`.

```bash
cd music-visualizer
git init && git add . && git commit -m "Pulse"
git branch -M main
git remote add origin https://github.com/<you>/music-visualizer.git
git push -u origin main
```

## Optional: Spotify song names in mic mode

When you visualize Spotify through the mic, Pulse can show the song name and use the album's colors.

1. Create an app at https://developer.spotify.com/dashboard and choose **Web API**.
2. Add your exact Pages URL, with the trailing slash, as a Redirect URI. The source panel on the site shows the exact string.
3. Put the Client ID in `config.js`, or paste it into the source panel.
4. Add any other Spotify accounts that will use it under **User Management**.

As of 2026, Spotify's Development Mode requires the app owner to have Premium and allows only a few users.

## Phone tips

- **Full screen on iPhone:** tap Share, then Add to Home Screen, and open Pulse from your home screen.
- The controls fade while music plays. Tap the visuals to bring them back.
- Lock-screen play, pause and skip work through the Media Session API.

## Credits

The fonts are Big Shoulders Display and Familjen Grotesk, both under the SIL Open Font License (see `fonts/`). Previews come from Apple Music. Full songs come from independent artists on Audius.
