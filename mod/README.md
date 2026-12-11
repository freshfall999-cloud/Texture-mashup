# Texture Mashup (Fabric mod, Minecraft 1.21.11)

Mix the resource packs you already have, inside the game:

- **Styles**: choose, style by style, which pack to use. Swords from one pack, armor from another, the sky
  from a third.
- **Presets**: save a set of picks under a name and switch between sets.
- **Save as pack / Export mashup**: write what you see in the game as one new resource pack.

This is the in-game companion to the [Texture Mashup website](../README.md). The website lets you pick
single textures; the mod works with whole styles and whole packs.

The mod comes with no textures of its own. It only reads packs from your own `resourcepacks` folder.

## Using it

Open the Styles screen with the **M** key while playing (change it under Options, Controls, Key Binds,
Texture Mashup), or with the **Styles...** button on the Resource Packs screen.

1. Pick a style on the left, for example Swords. The number next to it is how many of your packs have
   something for it.
2. Click the pack you want that style from. **No change** leaves the style to your normal pack list.
3. Press **Done**. The game reloads once and shows your picks.

Your picks are kept in a pack called **Mashup Styles**, which the mod writes to your `resourcepacks` folder
and keeps on top of your pack list. **Reset** clears all picks and removes that pack again.

### Styles

Swords, Axes, Tools, Mace & spears, Bows & arrows, Armor, Totem & shield, Crystal & anchor, Pearls & potions,
Food, Ores & gems, Other items, Fire, Blocks, Hotbar & hearts, Inventory, Menus & buttons, Particles,
Sky & weather, Mobs & players, Sounds, Font, Everything else.

A style takes the textures together with their models, so a pack's custom 3D sword still works, including
the extra textures that model needs.

### Presets

Open **Presets** at the bottom of the style list, type a name and press **Save picks**. **Use** loads a
preset, **Delete** removes it.

### Saving a resource pack

**Save as pack** (Styles screen) and **Export mashup** (Resource Packs screen) both write
`Mashup <date and time>.zip` to your `resourcepacks` folder. It holds every pack you have turned on, in
their order, with your style picks on top, merged into one pack:

- A higher pack wins over a lower one, file by file. Lower packs fill the gaps.
- An animated texture keeps the animation settings of the pack it comes from.
- Language files and texture atlas lists are combined from all packs.
- Packs built into the game or into other mods are left out.

Check each pack's license before you share a mashup with others.

## Performance

- Picks become a normal resource pack on disk. While you play, the mod does nothing per frame or per tick
  except check its key.
- Packs are read in the background, and a pack that did not change is not read again.
- Preview pictures are loaded in the background, shrunk to thumbnails and freed when the screen closes.
- The screen is flat rectangles, text and thumbnails, with no background blur.

## Installing

1. Install [Fabric Loader](https://fabricmc.net/use/) for Minecraft 1.21.11.
2. Put the [Fabric API](https://modrinth.com/mod/fabric-api) jar and this mod's jar in your `mods` folder.
   A built jar is in [`release/`](release/).

## Building

Needs Java 21.

```
./gradlew build
```

The jar is written to `build/libs/`. `./gradlew test` runs the unit tests.
`./gradlew runClientGameTest` starts the real game and drives the Styles screen with the mouse
(on Linux without a screen: `xvfb-run -a ./gradlew runClientGameTest`).
