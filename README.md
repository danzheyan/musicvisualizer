# Pulse — Music Visualizer

A static, no-build music visualizer that runs in any modern browser (including phones) and deploys to GitHub Pages.

**Styles:** Bars, Radial, Waveform, Particles, Tunnel. Tap the screen (or press → / Space) to switch.

## Audio sources

| Source | Where it works | Use it for |
|---|---|---|
| 🎤 Microphone | Phones + desktop | Anything playing out loud: Spotify app, YouTube, a speaker, live music |
| 🖥️ Tab audio | Desktop Chrome / Edge | YouTube or the Spotify Web Player in another tab (tick **Share tab audio**) |
| 📁 Audio file | Everywhere | Local MP3/M4A/WAV files |

**Why not plug straight into Spotify/YouTube?** Neither service lets a website read its raw audio (DRM and cross-origin rules), and Spotify removed its audio-analysis API for new apps. So the visuals react to sound captured by the mic or the tab. Spotify Connect is optional and adds the current track and album-art colors.

## Deploy to GitHub Pages

1. Create a new GitHub repo (for example `music-visualizer`) and upload every file in this folder to the repo root (`.nojekyll` included).
2. In the repo, go to **Settings → Pages → Build and deployment**. Pick **Deploy from a branch**, choose `main` and `/ (root)`, then click **Save**.
3. About a minute later the site is live at `https://<your-username>.github.io/music-visualizer/`.

HTTPS is required for mic access, and GitHub Pages provides it.

From the command line:
```bash
cd music-visualizer
git init && git add . && git commit -m "Pulse visualizer"
git branch -M main
git remote add origin https://github.com/<you>/music-visualizer.git
git push -u origin main
```

## Optional: Spotify “now playing”

1. Open https://developer.spotify.com/dashboard and choose **Create app**. Select **Web API**.
2. Under **Redirect URIs**, add your exact Pages URL, including the trailing slash, e.g. `https://<you>.github.io/music-visualizer/`. (The site's Spotify setup panel shows the exact string.)
3. Copy the **Client ID** into `config.js` (`spotifyClientId: "..."`), or paste it into the setup panel on the site.
4. Under **User Management**, add the Spotify accounts that will log in.

Development Mode limits, as of 2026: the app owner needs Spotify Premium, and only a few allow-listed users can log in. This is fine for personal use. Login uses PKCE, so there's no client secret and no backend.

## Tips for phones

- **iPhone fullscreen:** Safari can't make a web page fullscreen. Tap **Share → Add to Home Screen** and open Pulse from the icon to get a full-screen app.
- **Best setup:** play music on a speaker or another device, and point your phone's mic at it. If you play music on the same phone, some phones lower the volume or switch output while the mic is in use.
- Turn **Sensitivity** up for quiet rooms and down for loud ones.
- The screen stays awake while the visualizer runs, on browsers that support the Wake Lock API.

## Files

- `index.html`, `style.css`, `app.js` — the app
- `config.js` — optional Spotify Client ID
- `manifest.webmanifest`, icons — the “Add to Home Screen” app
