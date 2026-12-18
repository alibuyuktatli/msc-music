# MWC/MSC CD Music Downloader

## Portable Windows app

Extract the distributed ZIP and run `MWC-MSC CD Music Downloader.exe`. Node.js does not need to be installed. Select your game folder in the app. It includes yt-dlp and FFmpeg; an internet connection is needed to download music and cover images.

Third-party notices and license files are in `resources\bin`.

## Build

For maintainers, install Node.js and run:

```powershell
npm install
npm run build:portable
```

The Windows x64 ZIP is created in `dist`. The build script downloads yt-dlp and the FFmpeg GPL shared build, then bundles them with the app.
