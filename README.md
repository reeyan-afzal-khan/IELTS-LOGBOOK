# IELTS Logbook

A web app for IELTS practice and session reflections. The practice areas for Listening, Reading, Writing, and Speaking are ready for materials. The logbook records practice dates, skills, optional band scores, reflections, and what to practise next.

## Run locally

From the repository root, run the development server with Node.js.

```sh
node tools/serve.mjs
```

Open [IELTS Logbook](http://127.0.0.1:5178/). If the port is in use, pass a different port as an argument. The app requires no build or dependency installation. To host it, serve the contents of `web/` as static files.

Entries and appearance preferences are saved in the current browser for the app's address.

## Appearance

The horizontal header, four palettes, and paper textures come from HANZAI-ORIGINS. In **Settings → Appearance**, choose a palette or have the app follow the device's light and dark mode. The original palettes and textures live in `web/themes/`. The bundled app uses system font fallbacks if Archivo or Fraunces are unavailable.
