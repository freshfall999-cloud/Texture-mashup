# Texture Mashup

Mix textures from several Minecraft resource packs into one new pack.
It is a web app you can install (a PWA), and it runs on Windows and on iPhone/iPad.

**Open the app:** https://freshfall999-cloud.github.io/Texture-mashup/

Everything happens on your device. Your packs are never uploaded.

## What it does

- Reads Java Edition packs (`.zip`) and Bedrock Edition packs (`.mcpack`, `.mcaddon`, `.zip`).
- Shows every texture as a thumbnail, grouped into blocks, items, mobs, menus and so on, with search.
- You order the packs. The top pack supplies everything it has and lower packs fill the gaps.
- Tap any texture to take it from a different pack, or leave it out. "Take all shown from" moves a whole
  category or search result at once.
- Builds a new pack: a `.zip` for Java or a `.mcpack` for Bedrock, with its own name, description and icon.
- You can also save single textures as images.

## Using it

1. **Add packs.** Pick two or more pack files (or drop them on the page on a PC).
2. **Choose textures.** Reorder packs with the arrows, then tap textures to pick by hand.
3. **Build.** Name the pack, press *Build mashup pack*, then save or share the file.

### Putting the pack in the game

| Where | How |
| --- | --- |
| Windows, Java Edition | Options, Resource Packs, Open Pack Folder. Move the `.zip` there. |
| Windows, Bedrock Edition | Double-click the `.mcpack`. |
| iPhone / iPad | Tap *Share to Minecraft* after building, or save the `.mcpack` to Files and open it. |

### Installing the app

- **Windows (Edge or Chrome):** use the install icon in the address bar, or the *Install app* button.
- **iPhone / iPad (Safari):** Share, then *Add to Home Screen*.

After the first visit the app also works offline.

## Good to know

- One mashup uses one edition. Java and Bedrock name their files differently and the app does not convert between them.
- Animated textures keep the animation settings of the pack they come from.
- Bedrock `terrain_texture.json`, `item_texture.json` and `flipbook_textures.json`, and Java language and atlas files,
  are combined from all packs instead of one replacing the other.
- Marketplace packs are encrypted and cannot be read.
- Hand picks are remembered in the browser. Add the same pack files again after a reload and they come back.
- Packs belong to their artists. Check each pack's license before sharing a mashup.
- The default textures are Mojang's work, so they are not published in the open. The file in `samples/` is encrypted
  and the app asks for a password before showing them. The password is remembered on the device until you press
  *Lock again*. Keep it to yourself: giving the password out is the same as publishing the textures.

## How it is built

Plain HTML, CSS and JavaScript with no build step and no dependencies.

| File | Job |
| --- | --- |
| `js/zip.js` | Reads a zip's index without loading the whole file, and writes new zips by copying compressed data as it is. Large packs need little memory. |
| `js/packs.js` | Finds packs inside an archive and sorts their files into categories. |
| `js/mashup.js` | Pack order, hand picks and writing the new pack. |
| `js/tga.js` | TGA decoder for Bedrock thumbnails. |
| `js/lock.js` | Password lock (AES-256-GCM) for the default textures. |
| `samples/default-textures.bin` | Minecraft's default 1.21.11 textures, encrypted. They only show after you enter the password. |
| `tools/lock-textures.js` | Makes that encrypted file from a template pack. Use it to change the password. |
| `js/app.js` | The interface. |
| `sw.js`, `manifest.webmanifest` | Offline support and installing. |

### Running it yourself

Serve the folder with any static web server, for example:

```
npx serve .
```

### Tests

```
node --test tests/core.test.js   # zip, pack detection, mashup rules
node tests/e2e.js                # browser run-through (needs Playwright with Chromium)
```

### Changing the password

You need the original template zip (it is not in this repository):

```
TM_PASSWORD='new password' node tools/lock-textures.js path/to/1.21.11-template.zip
```

Commit the new `samples/default-textures.bin` and bump `CACHE` in `sw.js`. Never commit the unlocked zip.

### Publishing

The site is the repository itself, served by GitHub Pages from the branch root. When you change files, also
bump `CACHE` in `sw.js` so installed copies pick up the new version.

## In-game mod

[`mod/`](mod/) holds **Texture Mashup for Fabric** (Minecraft 1.21.11), the in-game companion to this site.
It adds a Styles screen where you choose which of your own packs to use for swords, armor, sky and so on,
keeps presets, and saves the result as one resource pack. A built jar is in
[`mod/release/`](mod/release/); see [`mod/README.md`](mod/README.md).
