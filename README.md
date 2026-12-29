# Shapes Desktop

Describe a part, get a model you can print. Shapes is a 3D viewer with a Claude chat next to it: Claude writes the shape as a script, the viewer shows it, and you arrange, check and send it to a Bambu Lab printer. This is the version that runs on your own Windows PC, with no server and no Shapes account.

## Install

1. Download `Shapes-Desktop-<version>-windows-x64.zip` from the [latest release](../../releases/latest) and extract it to a folder of your own, such as your user folder (not Program Files).
2. Start `Shapes.exe` in the `Shapes` folder. It is not signed: if Windows warns, choose **More info**, then **Run anyway**.
3. Printer icon > **Find my printer**. Turn on **LAN Only Mode** and **Developer Mode** on the printer first.
4. **Sign in to Claude** above the chat box, with your own account. Only the chat needs the internet.

**Needs:** Windows 10 or 11 (64-bit), and [Bambu Studio](https://bambulab.com/download/studio) for slicing and sending. Prints are sliced for the Bambu Lab X2D; other models get status and controls, and print through Bambu Studio.

**Optional:** ffmpeg on the PATH for the printer camera, Python with numpy and Pillow for Claude's preview pictures.

**Update:** close Shapes and extract the new version over the old folder. Projects, the Claude login and the printer stay; files you changed in `app\library` are replaced.

**Remove:** delete the folder. Your projects are in `app\projects`, so copy those first.

Do not give away a copy of a folder you have used: `data` holds your Claude login and `app\projects` your printer's access code.

## Check the download

Every release is built by GitHub Actions from the source here. Its notes link to the build log and the VirusTotal scans, and list SHA-256 checksums. Check yours in PowerShell:

```powershell
Get-FileHash Shapes-Desktop-<version>-windows-x64.zip
```

A few antivirus engines may flag a small unsigned program with a generic name.

## Build it yourself

Needs [Rust](https://rustup.rs), Node.js 22 or newer and PowerShell 7:

```powershell
npm ci
.\desktop\build.ps1
```

That puts the app in `Shapes` in your user folder; run it again to update it. `desktop\package.ps1 -Out <new folder>` makes the release zip. How it works: [docs/desktop.md](docs/desktop.md).

## Layout

| Folder | What |
|---|---|
| `desktop/` | the window (Rust, WebView2) and the build scripts |
| `viewer/` | the page and its local server (Node) |
| `lib/` | shapes, plates, printability, assembly, wiring; most files are also command line tools |
| `library/` | bought parts that projects share |
| `docs/` | how each feature works; Claude reads these too |

The print bed drawings and default print profiles come from [Bambu Studio](https://github.com/bambulab/BambuStudio), the filament list from the [Open Filament Database](https://github.com/OpenFilamentCollective/open-filament-database). Not affiliated with Bambu Lab or Anthropic.
