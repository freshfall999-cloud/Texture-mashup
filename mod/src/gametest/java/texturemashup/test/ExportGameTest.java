package texturemashup.test;

import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.minecraft.client.gui.screen.TitleScreen;
import net.minecraft.client.gui.screen.option.OptionsScreen;
import net.minecraft.client.gui.screen.pack.PackScreen;
import net.minecraft.util.Identifier;

import texturemashup.TextureMashupClient;
import texturemashup.gui.StudioScreen;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

import javax.imageio.ImageIO;

/**
 * Starts the real game with three made-up packs and uses the mod the way a
 * player would: opens Styles, picks packs with the mouse, saves a preset,
 * closes, and checks what the game then loads and what gets exported.
 */
public class ExportGameTest implements FabricClientGameTest {
	private static final String META = "{\"pack\":{\"pack_format\":75,\"min_format\":69,\"max_format\":75,\"description\":\"test\"}}";
	private static final String T = "assets/minecraft/textures/";
	private static final String[] ITEMS = {
		"diamond_sword", "netherite_sword", "iron_sword", "diamond_axe", "netherite_axe", "diamond_pickaxe", "diamond_shovel", "mace",
		"bow", "arrow", "diamond_chestplate", "diamond_helmet", "netherite_chestplate", "totem_of_undying", "end_crystal",
		"ender_pearl", "splash_potion", "experience_bottle", "golden_apple", "cooked_beef", "golden_carrot", "diamond", "book", "bone", "stick"};
	private static final String[] OTHERS = {
		"block/obsidian", "block/diamond_ore", "block/emerald_ore", "block/stone", "block/oak_planks", "block/grass_block_side", "block/fire_0",
		"gui/sprites/hud/heart/full", "gui/sprites/hud/crosshair", "particle/critical_hit", "particle/damage", "environment/celestial/sun",
		"entity/end_crystal/end_crystal"};

	@Override
	public void runTest(ClientGameTestContext context) {
		Path dir = context.computeOnClient(client -> client.getResourcePackDir());
		byte[] rubySword = picture("diamond_sword", new Color(0xE0, 0x3A, 0x4E));
		byte[] azurePickaxe = picture("diamond_pickaxe", new Color(0x3A, 0x8D, 0xE0));
		byte[] mossSun = picture("environment/celestial/sun", new Color(0x6F, 0xB5, 0x4A));
		writePack(dir.resolve("Ruby PvP.zip"), new Color(0xE0, 0x3A, 0x4E), ITEMS.length, OTHERS.length);
		writePack(dir.resolve("Azure Default Edit 16x.zip"), new Color(0x3A, 0x8D, 0xE0), ITEMS.length, OTHERS.length);
		writePack(dir.resolve("Moss.zip"), new Color(0x6F, 0xB5, 0x4A), 6, OTHERS.length);
		writePack(dir.resolve("Sunset Sky Overlay.zip"), new Color(0xF2, 0x8C, 0x38), 0, OTHERS.length);
		writePack(dir.resolve("Violet Swords.zip"), new Color(0x9A, 0x5C, 0xE6), 3, 0);
		// Optional: a real pack of your own to look at in the screenshots.
		String extra = System.getenv("TM_EXTRA_PACK");
		if (extra != null && !extra.isEmpty()) {
			try {
				Files.copy(Path.of(extra), dir.resolve("Extra " + Path.of(extra).getFileName()));
			} catch (IOException e) {
				throw new UncheckedIOException(e);
			}
		}

		context.runOnClient(client -> {
			client.getResourcePackManager().scanPacks();
			if (!client.getResourcePackManager().enable("file/Azure Default Edit 16x.zip")) throw new AssertionError("the test packs were not found by the game");
			client.options.refreshResourcePacks(client.getResourcePackManager());
		});
		waitForReload(context);
		context.getInput().resizeWindow(1280, 720);
		context.runOnClient(client -> {
			client.options.getGuiScale().setValue(2);
			client.onResolutionChanged();
		});

		// The buttons on the game's own Resource Packs screen.
		context.waitForScreen(TitleScreen.class);
		context.clickScreenButton("menu.options");
		context.waitForScreen(OptionsScreen.class);
		context.clickScreenButton("options.resourcepack");
		context.waitForScreen(PackScreen.class);
		context.waitTicks(5);
		context.takeScreenshot("1-pack-screen");
		context.clickScreenButton("texture_mashup.styles");
		context.waitForScreen(StudioScreen.class);
		context.waitFor(client -> ((StudioScreen) client.currentScreen).ready());
		context.waitTicks(30);
		context.takeScreenshot("2-styles-swords");

		// Pick with real mouse clicks.
		hover(context, "card:swords:Ruby PvP.zip");
		context.waitTicks(8);
		context.takeScreenshot("3-styles-hover");
		click(context, "card:swords:Ruby PvP.zip");
		// The sky is further down the list: scroll to it with the wheel.
		hover(context, "page:presets");
		context.getInput().scroll(-12);
		context.waitTicks(15);
		click(context, "page:sky");
		context.waitTicks(20);
		click(context, "card:sky:Moss.zip");
		context.waitTicks(15);
		context.takeScreenshot("4-styles-sky-picked");

		click(context, "page:presets");
		context.waitTicks(10);
		context.runOnClient(client -> client.currentScreen.setFocused(client.currentScreen.children().get(0)));
		context.getInput().typeChars("Crystal PvP");
		click(context, "preset:save");
		context.waitTicks(10);
		context.takeScreenshot("5-presets");

		// The same screen in a small window.
		context.getInput().resizeWindow(854, 480);
		context.waitTicks(10);
		hover(context, "page:presets");
		context.getInput().scroll(30);
		context.waitTicks(15);
		click(context, "page:swords");
		context.waitTicks(20);
		context.takeScreenshot("6-styles-small-window");
		context.getInput().resizeWindow(1280, 720);
		context.waitTicks(5);

		// Done: the picks become a pack on top of the others, and the game uses it.
		click(context, "button:done");
		context.waitForScreen(OptionsScreen.class);
		Path live = dir.resolve(TextureMashupClient.LIVE_NAME);
		context.waitFor(client -> Files.exists(live.resolve("pack.mcmeta")) && client.options.resourcePacks.contains(TextureMashupClient.LIVE_ID), 600);
		waitForReload(context);
		context.takeScreenshot("7-applied");
		same(read(live.resolve(T + "item/diamond_sword.png")), rubySword, "the sword in the styles pack");
		same(read(live.resolve(T + "environment/celestial/sun.png")), mossSun, "the sun in the styles pack");
		if (Files.exists(live.resolve(T + "item/diamond_pickaxe.png"))) throw new AssertionError("a style that was not picked was copied");
		context.runOnClient(client -> {
			List<String> enabled = client.options.resourcePacks;
			if (!enabled.get(enabled.size() - 1).equals(TextureMashupClient.LIVE_ID)) throw new AssertionError("the styles pack is not on top: " + enabled);
			expectFrom(client, "textures/item/diamond_sword.png", TextureMashupClient.LIVE_ID);
			expectFrom(client, "textures/environment/celestial/sun.png", TextureMashupClient.LIVE_ID);
			expectFrom(client, "textures/item/diamond_pickaxe.png", "file/Azure Default Edit 16x.zip");
		});

		// Open again: the picks are remembered. Then save everything as one pack.
		context.setScreen(() -> new StudioScreen(null));
		context.waitFor(client -> ((StudioScreen) client.currentScreen).ready());
		context.waitTicks(20);
		context.takeScreenshot("8-styles-reopened");
		click(context, "button:export");
		Path exported = waitForMashup(context, dir);
		context.waitTicks(10);
		context.takeScreenshot("9-saved-as-pack");
		try (ZipFile zip = new ZipFile(exported.toFile())) {
			same(zip.getInputStream(zip.getEntry(T + "item/diamond_sword.png")).readAllBytes(), rubySword, "the sword in the saved pack");
			same(zip.getInputStream(zip.getEntry(T + "environment/celestial/sun.png")).readAllBytes(), mossSun, "the sun in the saved pack");
			same(zip.getInputStream(zip.getEntry(T + "item/diamond_pickaxe.png")).readAllBytes(), azurePickaxe, "the pickaxe in the saved pack");
			if (zip.getEntry("pack.mcmeta") == null) throw new AssertionError("pack.mcmeta is missing");
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		String id = "file/" + exported.getFileName();
		context.runOnClient(client -> {
			client.getResourcePackManager().scanPacks();
			if (!client.getResourcePackManager().getIds().contains(id)) throw new AssertionError("the game does not list " + id);
		});

		// Reset takes the styles pack away again.
		context.setScreen(() -> new StudioScreen(null));
		context.waitFor(client -> ((StudioScreen) client.currentScreen).ready());
		context.waitTicks(5);
		click(context, "button:reset");
		click(context, "button:done");
		context.waitFor(client -> !Files.exists(live) && !client.options.resourcePacks.contains(TextureMashupClient.LIVE_ID), 600);
		waitForReload(context);
		context.runOnClient(client -> expectFrom(client, "textures/item/diamond_sword.png", "file/Azure Default Edit 16x.zip"));

		// The Export mashup button on the Resource Packs screen still works on its own.
		try {
			Files.delete(exported);
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		context.setScreen(() -> new TitleScreen());
		context.waitForScreen(TitleScreen.class);
		context.clickScreenButton("menu.options");
		context.waitForScreen(OptionsScreen.class);
		context.clickScreenButton("options.resourcepack");
		context.waitForScreen(PackScreen.class);
		context.clickScreenButton("texture_mashup.export");
		Path second = waitForMashup(context, dir);
		try (ZipFile zip = new ZipFile(second.toFile())) {
			if (zip.getEntry(T + "item/diamond_pickaxe.png") == null) throw new AssertionError("the exported pack is missing files");
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		waitForReload(context);
		context.setScreen(() -> new TitleScreen());
		context.waitForScreen(TitleScreen.class);
	}

	private static void expectFrom(net.minecraft.client.MinecraftClient client, String texture, String packId) {
		String from = client.getResourceManager().getResource(Identifier.ofVanilla(texture)).map(r -> r.getPackId()).orElse("nothing");
		if (!from.equals(packId)) throw new AssertionError(texture + " should come from " + packId + " but comes from " + from);
	}

	private static void waitForReload(ClientGameTestContext context) {
		context.waitTicks(3);
		context.waitFor(client -> client.getOverlay() == null, 1200);
		context.waitTicks(3);
	}

	private static int[] place(ClientGameTestContext context, String key) {
		return context.computeOnClient(client -> {
			int[] at = ((StudioScreen) client.currentScreen).center(key);
			if (at == null) throw new AssertionError(key + " is not on the screen");
			int scale = client.getWindow().getScaleFactor();
			return new int[] {at[0] * scale, at[1] * scale};
		});
	}

	private static void hover(ClientGameTestContext context, String key) {
		int[] at = place(context, key);
		context.getInput().setCursorPos(at[0], at[1]);
	}

	private static void click(ClientGameTestContext context, String key) {
		context.waitTicks(2);
		hover(context, key);
		context.waitTicks(1);
		context.getInput().pressMouse(0);
		context.waitTicks(2);
	}

	private static Path waitForMashup(ClientGameTestContext context, Path dir) {
		for (int tick = 0; tick < 600; tick++) {
			context.waitTick();
			try (Stream<Path> files = Files.list(dir)) {
				List<Path> found = files.filter(p -> p.getFileName().toString().startsWith("Mashup 2") && p.getFileName().toString().endsWith(".zip")).toList();
				if (!found.isEmpty()) return found.get(0);
			} catch (IOException e) {
				throw new UncheckedIOException(e);
			}
		}
		throw new AssertionError("no mashup pack was written to " + dir);
	}

	private static byte[] read(Path file) {
		try {
			return Files.readAllBytes(file);
		} catch (IOException e) {
			throw new AssertionError(file + " is missing", e);
		}
	}

	private static void same(byte[] actual, byte[] expected, String what) {
		if (!Arrays.equals(actual, expected)) throw new AssertionError(what + " is not the one that was picked");
	}

	/** A simple drawn stand-in for a texture, in the pack's colour. */
	private static byte[] picture(String name, Color color) {
		BufferedImage image = new BufferedImage(16, 16, BufferedImage.TYPE_INT_ARGB);
		Graphics2D g = image.createGraphics();
		int seed = name.hashCode();
		if (name.contains("/")) {
			g.setColor(color.darker());
			g.fillRect(0, 0, 16, 16);
			g.setColor(color);
			for (int i = 0; i < 40; i++) {
				seed = seed * 1103515245 + 12345;
				g.fillRect((seed >>> 8) % 16, (seed >>> 16) % 16, 2, 1);
			}
		} else {
			g.setColor(color.darker().darker());
			for (int i = 2; i < 13; i++) g.fillRect(i, 14 - i, 3, 3);
			g.setColor(color);
			for (int i = 3; i < 13; i++) g.fillRect(i, 14 - i, 2, 2);
			g.setColor(Color.WHITE);
			g.fillRect(4 + Math.abs(seed % 8), 3 + Math.abs(seed / 8 % 8), 2, 2);
		}
		g.dispose();
		try {
			ByteArrayOutputStream out = new ByteArrayOutputStream();
			ImageIO.write(image, "png", out);
			return out.toByteArray();
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	private static void writePack(Path file, Color color, int items, int others) {
		try {
			Files.createDirectories(file.getParent());
			try (OutputStream out = Files.newOutputStream(file); ZipOutputStream zip = new ZipOutputStream(out)) {
				zip.putNextEntry(new ZipEntry("pack.mcmeta"));
				zip.write(META.getBytes(StandardCharsets.UTF_8));
				zip.closeEntry();
				for (int i = 0; i < items; i++) {
					zip.putNextEntry(new ZipEntry(T + "item/" + ITEMS[i] + ".png"));
					zip.write(picture(ITEMS[i], color));
					zip.closeEntry();
				}
				for (int i = 0; i < others; i++) {
					zip.putNextEntry(new ZipEntry(T + OTHERS[i] + ".png"));
					zip.write(picture(OTHERS[i], color));
					zip.closeEntry();
				}
			}
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}
}
