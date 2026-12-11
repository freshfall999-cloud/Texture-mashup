package texturemashup.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

class StyleBuilderTest {
	private static final String A = "assets/minecraft/";
	private static final String T = A + "textures/";
	private static final String META = "{\"pack\":{\"pack_format\":75,\"description\":\"x\"}}";

	@TempDir
	Path tmp;

	private Path zipPack(String name, String... pairs) throws IOException {
		Path file = tmp.resolve(name);
		try (OutputStream out = Files.newOutputStream(file); ZipOutputStream zip = new ZipOutputStream(out)) {
			for (int i = 0; i < pairs.length; i += 2) {
				zip.putNextEntry(new ZipEntry(pairs[i]));
				zip.write(pairs[i + 1].getBytes(StandardCharsets.UTF_8));
				zip.closeEntry();
			}
		}
		return file;
	}

	private static String read(Path file) throws IOException {
		return Files.readString(file, StandardCharsets.UTF_8);
	}

	@Test
	void everyFileBelongsToOneStyle() {
		assertEquals("swords", Categories.of(T + "item/diamond_sword.png").id());
		assertEquals("swords", Categories.of(A + "models/item/diamond_sword.json").id());
		assertEquals("swords", Categories.of(A + "items/netherite_sword.json").id());
		assertEquals("axes", Categories.of(T + "item/iron_axe.png").id());
		assertEquals("tools", Categories.of(T + "item/iron_pickaxe.png").id());
		assertEquals("bows", Categories.of(T + "item/bow_pulling_0.png").id());
		assertEquals("items", Categories.of(T + "item/bowl.png").id());
		assertEquals("armor", Categories.of(T + "entity/equipment/humanoid/diamond.png").id());
		assertEquals("armor", Categories.of(T + "item/diamond_chestplate.png").id());
		assertEquals("totem", Categories.of(T + "item/totem_of_undying.png").id());
		assertEquals("crystal", Categories.of(T + "entity/end_crystal/end_crystal.png").id());
		assertEquals("crystal", Categories.of(A + "blockstates/respawn_anchor.json").id());
		assertEquals("pearls", Categories.of(T + "item/ender_pearl.png").id());
		assertEquals("food", Categories.of(T + "item/golden_apple.png").id());
		assertEquals("ores", Categories.of(T + "block/deepslate_diamond_ore.png").id());
		assertEquals("fire", Categories.of(T + "block/fire_0.png.mcmeta").id());
		assertEquals("blocks", Categories.of(T + "block/stone.png").id());
		assertEquals("hud", Categories.of(T + "gui/sprites/hud/hotbar.png").id());
		assertEquals("inventory", Categories.of(T + "gui/container/inventory.png").id());
		assertEquals("menus", Categories.of(T + "gui/title/minecraft.png").id());
		assertEquals("particles", Categories.of(T + "particle/critical_hit.png").id());
		assertEquals("sky", Categories.of(T + "environment/celestial/sun.png").id());
		assertEquals("mobs", Categories.of(T + "entity/creeper/creeper.png").id());
		assertEquals("sounds", Categories.of(A + "sounds/random/bow.ogg").id());
		assertEquals("sounds", Categories.of(A + "sounds.json").id());
		assertEquals("other", Categories.of(T + "painting/kebab.png").id());
		assertNull(Categories.of(A + "lang/en_us.json"));
		assertNull(Categories.of("pack.mcmeta"));
	}

	@Test
	void scanCountsFilesAndPicksPreviews() throws IOException {
		Path pack = zipPack("p.zip",
				"pack.mcmeta", META,
				T + "item/wooden_sword.png", "w",
				T + "item/diamond_sword.png", "d",
				T + "item/stone_sword.png", "s",
				T + "item/iron_sword.png", "i",
				A + "models/item/diamond_sword.json", "{}",
				T + "block/stone.png", "b",
				A + "lang/en_us.json", "{}");
		PackScan.Pack scan = PackScan.scan(pack);
		assertEquals(List.of("swords", "blocks"), List.copyOf(scan.styles().keySet()));
		PackScan.Style swords = scan.styles().get("swords");
		assertEquals(5, swords.files());
		// The well-known ones first, then whatever else is there.
		assertEquals(List.of(T + "item/diamond_sword.png", T + "item/iron_sword.png", T + "item/stone_sword.png"), swords.previews());
	}

	@Test
	void buildsAPackFromPicks() throws IOException {
		Path red = zipPack("red.zip",
				"pack.mcmeta", META,
				T + "item/diamond_sword.png", "red-sword",
				T + "item/diamond_sword.png.mcmeta", "red-anim",
				A + "models/item/diamond_sword.json", "{\"parent\":\"custom:blade\",\"textures\":{\"layer0\":\"minecraft:item/diamond_sword\"}}",
				"assets/custom/models/blade.json", "{\"textures\":{\"a\":\"custom:blade_tex\",\"b\":\"block/stone\",\"p\":\"#a\"}}",
				"assets/custom/textures/blade_tex.png", "red-blade",
				T + "block/stone.png", "red-stone",
				T + "environment/celestial/sun.png", "red-sun",
				T + "item/ender_pearl.png", "red-pearl");
		Path blue = zipPack("blue.zip",
				"pack.mcmeta", META,
				T + "item/diamond_sword.png", "blue-sword",
				T + "block/stone.png", "blue-stone",
				T + "environment/celestial/sun.png", "blue-sun");

		Map<String, Path> picks = new LinkedHashMap<>();
		picks.put("swords", red);
		picks.put("sky", blue);
		Path dir = tmp.resolve("out").resolve("Mashup Styles");
		Files.createDirectories(dir.getParent());
		StyleBuilder.Result result = StyleBuilder.build(picks, dir, new byte[] {1, 2, 3});

		assertEquals(2, result.styles());
		assertEquals("red-sword", read(dir.resolve(T + "item/diamond_sword.png")));
		assertEquals("red-anim", read(dir.resolve(T + "item/diamond_sword.png.mcmeta")));
		assertEquals("blue-sun", read(dir.resolve(T + "environment/celestial/sun.png")));
		// The sword's custom model and the texture it needs come along...
		assertTrue(Files.exists(dir.resolve("assets/custom/models/blade.json")));
		assertEquals("red-blade", read(dir.resolve("assets/custom/textures/blade_tex.png")));
		// ...and so does a block texture that model uses, as blocks were not picked.
		assertEquals("red-stone", read(dir.resolve(T + "block/stone.png")));
		// Nothing else from the red pack.
		assertFalse(Files.exists(dir.resolve(T + "item/ender_pearl.png")));
		assertEquals(3, Files.size(dir.resolve("pack.png")));
		JsonObject meta = JsonParser.parseString(read(dir.resolve("pack.mcmeta"))).getAsJsonObject();
		assertEquals(75, meta.getAsJsonObject("pack").get("pack_format").getAsInt());
		assertTrue(StyleBuilder.isOurs(dir));

		// A pick always decides its own files, whatever another pack's model points to.
		picks.put("blocks", blue);
		StyleBuilder.build(picks, dir, null);
		assertEquals("blue-stone", read(dir.resolve(T + "block/stone.png")));
		assertFalse(Files.exists(dir.resolve("pack.png")), "the old folder is replaced, not added to");

		// No picks: the folder goes away.
		StyleBuilder.build(Map.of(), dir, null);
		assertFalse(Files.exists(dir));
	}

	@Test
	void keepsVersionOverlays() throws IOException {
		Path pack = zipPack("o.zip",
				"pack.mcmeta", "{\"pack\":{\"pack_format\":46,\"description\":\"x\"},\"overlays\":{\"entries\":[{\"formats\":[69,75],\"directory\":\"new\"}]}}",
				T + "item/iron_sword.png", "old",
				"new/" + T + "item/iron_sword.png", "new",
				"new/" + T + "block/stone.png", "stone",
				"stray/" + T + "item/gold_sword.png", "not an overlay");
		Path dir = tmp.resolve("Mashup Styles");
		StyleBuilder.build(Map.of("swords", pack), dir, null);
		assertEquals("old", read(dir.resolve(T + "item/iron_sword.png")));
		assertEquals("new", read(dir.resolve("tm0_new/" + T + "item/iron_sword.png")));
		assertFalse(Files.exists(dir.resolve("tm0_new/" + T + "block/stone.png")));
		assertFalse(Files.exists(dir.resolve("stray")));
		JsonObject meta = JsonParser.parseString(read(dir.resolve("pack.mcmeta"))).getAsJsonObject();
		JsonObject entry = meta.getAsJsonObject("overlays").getAsJsonArray("entries").get(0).getAsJsonObject();
		assertEquals("tm0_new", entry.get("directory").getAsString());
		assertEquals(69, entry.getAsJsonArray("formats").get(0).getAsInt());
	}

	@Test
	void neverReplacesSomeoneElsesFolder() throws IOException {
		Path dir = tmp.resolve("Mashup Styles");
		Files.createDirectories(dir);
		Files.writeString(dir.resolve("pack.mcmeta"), META);
		Files.writeString(dir.resolve("keep.txt"), "mine");
		Path pack = zipPack("p.zip", "pack.mcmeta", META, T + "item/iron_sword.png", "s");
		assertThrows(IOException.class, () -> StyleBuilder.build(Map.of("swords", pack), dir, null));
		assertThrows(IOException.class, () -> StyleBuilder.build(Map.of(), dir, null));
		assertEquals("mine", read(dir.resolve("keep.txt")));
	}

	@Test
	void ignoresPathsThatLeaveThePack() throws IOException {
		Path pack = zipPack("evil.zip",
				"pack.mcmeta", META,
				T + "item/../../../../escape_sword.png", "x",
				T + "item/iron_sword.png", "ok");
		Path dir = tmp.resolve("inner").resolve("Mashup Styles");
		Files.createDirectories(dir.getParent());
		StyleBuilder.build(Map.of("swords", pack, "items", pack), dir, null);
		assertEquals("ok", read(dir.resolve(T + "item/iron_sword.png")));
		try (var walk = Files.walk(tmp)) {
			assertFalse(walk.anyMatch(p -> p.getFileName().toString().contains("escape")));
		}
	}

	@Test
	void remembersPicksAndPresets() throws IOException {
		Path file = tmp.resolve("config").resolve("texture_mashup.json");
		Config config = new Config();
		config.picks.put("swords", "red.zip");
		config.presets.put("PvP", new LinkedHashMap<>(Map.of("sky", "blue.zip")));
		config.save(file);
		Config loaded = Config.load(file);
		assertEquals("red.zip", loaded.picks.get("swords"));
		assertEquals("blue.zip", loaded.presets.get("PvP").get("sky"));
		Files.writeString(file, "{ broken");
		assertTrue(Config.load(file).picks.isEmpty());
	}
}
