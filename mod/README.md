# Texture Mashup Export (Fabric mod, Minecraft 1.21.11)

Adds an **Export mashup** button to the game's Resource Packs screen.
It saves the packs you have turned on, in their order, as one new resource pack.

This is the in-game companion to the [Texture Mashup website](../README.md). The website lets you pick
single textures; the mod merges whole packs in the order you set in the game.

## Using it

1. Open **Options, Resource Packs**.
2. Move the packs you want to the right-hand list and put them in order. The top pack wins where two packs
   have the same texture.
3. Press **Export mashup** (top right). The screen closes like pressing Done, and a message shows when the
   pack is saved.
4. Open Resource Packs again. The new pack, named `Mashup <date and time>.zip`, is in the left-hand list and
   in your `resourcepacks` folder.

## What gets merged

- Only packs from your own `resourcepacks` folder (zip files or folders). Packs built into the game or into
  other mods are left out.
- A higher pack wins over a lower one, file by file. Lower packs fill the gaps.
- An animated texture keeps the animation settings of the pack it comes from.
- Language files and texture atlas lists are combined from all packs.
- The new pack takes its game-version settings from the top pack and its icon from the highest pack that has one.

Check each pack's license before you share a mashup with others.

## Installing

1. Install [Fabric Loader](https://fabricmc.net/use/) for Minecraft 1.21.11.
2. Put the [Fabric API](https://modrinth.com/mod/fabric-api) jar and this mod's jar in your `mods` folder.

## Building

Needs Java 21.

```
./gradlew build
```

The jar is written to `build/libs/`. `./gradlew test` runs the merge tests.
