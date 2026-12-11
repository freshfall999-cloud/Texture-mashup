package texturemashup.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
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
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

class PackMergerTest {
	private static final String T = "assets/minecraft/textures/";

	@TempDir
	Path tmp;

	private static byte[] bytes(String s) {
		return s.getBytes(StandardCharsets.UTF_8);
	}

	private Path zipPack(String name, Map<String, String> files) throws IOException {
		Path file = tmp.resolve(name);
		try (OutputStream out = Files.newOutputStream(file); ZipOutputStream zip = new ZipOutputStream(out)) {
			for (Map.Entry<String, String> e : files.entrySet()) {
				zip.putNextEntry(new ZipEntry(e.getKey()));
				zip.write(bytes(e.getValue()));
				zip.closeEntry();
			}
		}
		return file;
	}

	private Path folderPack(String name, Map<String, String> files) throws IOException {
		Path root = tmp.resolve(name);
		for (Map.Entry<String, String> e : files.entrySet()) {
			Path file = root.resolve(e.getKey());
			Files.createDirectories(file.getParent());
			Files.write(file, bytes(e.getValue()));
		}
		return root;
	}

	private static Map<String, String> unzip(Path file) throws IOException {
		Map<String, String> out = new LinkedHashMap<>();
		try (ZipFile zip = new ZipFile(file.toFile())) {
			Enumeration<? extends ZipEntry> all = zip.entries();
			while (all.hasMoreElements()) {
				ZipEntry e = all.nextElement();
				out.put(e.getName(), new String(zip.getInputStream(e).readAllBytes(), StandardCharsets.UTF_8));
			}
		}
		return out;
	}

	private static Map<String, String> pack(String... pairs) {
		Map<String, String> m = new LinkedHashMap<>();
		for (int i = 0; i < pairs.length; i += 2) m.put(pairs[i], pairs[i + 1]);
		return m;
	}

	@Test
	void higherPackWinsAndLowerPacksFillGaps() throws IOException {
		Path low = zipPack("Low.zip", pack(
				"pack.mcmeta", "{\"pack\":{\"pack_format\":15,\"description\":\"low\"}}",
				"pack.png", "low-icon",
				T + "block/stone.png", "low-stone",
				T + "block/dirt.png", "low-dirt",
				T + "block/fire_0.png", "low-fire",
				T + "block/fire_0.png.mcmeta", "low-anim",
				"assets/minecraft/lang/en_us.json", "{\"a\":\"low\",\"both\":\"low\"}",
				"assets/minecraft/atlases/blocks.json", "{\"sources\":[{\"type\":\"single\",\"resource\":\"low\"}]}",
				"assets/minecraft/textures/Thumbs.db", "junk"));
		Path high = folderPack("High", pack(
				"pack.mcmeta", "{\n // a comment\n \"pack\":{\"pack_format\":75,\"min_format\":69,\"max_format\":75,\"description\":\"high\"}}",
				T + "block/stone.png", "high-stone",
				T + "block/fire_0.png", "high-fire",
				"assets/minecraft/lang/en_us.json", "{\"b\":\"high\",\"both\":\"high\"}",
				"assets/minecraft/atlases/blocks.json", "{\"sources\":[{\"type\":\"single\",\"resource\":\"high\"}]}"));

		Path out = tmp.resolve("out");
		PackMerger.Result res = PackMerger.merge(List.of(low, high), out, "My: Mash/up", "made by test");
		assertEquals("My Mashup.zip", res.file().getFileName().toString());
		assertEquals(2, res.packs());
		assertTrue(res.warnings().isEmpty());

		Map<String, String> z = unzip(res.file());
		assertEquals(res.files(), z.size());
		assertEquals("high-stone", z.get(T + "block/stone.png"));
		assertEquals("low-dirt", z.get(T + "block/dirt.png"));
		assertEquals("high-fire", z.get(T + "block/fire_0.png"));
		assertFalse(z.containsKey(T + "block/fire_0.png.mcmeta"), "the lower pack's animation must not be put on the higher pack's texture");
		assertEquals("low-icon", z.get("pack.png"));
		assertFalse(z.keySet().stream().anyMatch(n -> n.endsWith("Thumbs.db")));

		JsonObject meta = JsonParser.parseString(z.get("pack.mcmeta")).getAsJsonObject().getAsJsonObject("pack");
		assertEquals(75, meta.get("pack_format").getAsInt());
		assertEquals("made by test", meta.get("description").getAsString());

		JsonObject lang = JsonParser.parseString(z.get("assets/minecraft/lang/en_us.json")).getAsJsonObject();
		assertEquals("low", lang.get("a").getAsString());
		assertEquals("high", lang.get("b").getAsString());
		assertEquals("high", lang.get("both").getAsString());
		assertEquals(2, JsonParser.parseString(z.get("assets/minecraft/atlases/blocks.json")).getAsJsonObject().getAsJsonArray("sources").size());
	}

	@Test
	void animationFollowsItsTexture() throws IOException {
		Path low = zipPack("Low.zip", pack("pack.mcmeta", "{\"pack\":{\"pack_format\":75}}", T + "block/lava.png", "low"));
		Path high = zipPack("High.zip", pack("pack.mcmeta", "{\"pack\":{\"pack_format\":75}}", T + "block/lava.png", "high", T + "block/lava.png.mcmeta", "high-anim",
				T + "block/orphan.png.mcmeta", "orphan"));
		Map<String, String> z = unzip(PackMerger.merge(List.of(low, high), tmp.resolve("out"), "x", "d").file());
		assertEquals("high-anim", z.get(T + "block/lava.png.mcmeta"));
		assertEquals("orphan", z.get(T + "block/orphan.png.mcmeta"));
	}

	@Test
	void doesNotOverwriteAnExistingPackAndReportsUnreadableOnes() throws IOException {
		Path good = zipPack("Good.zip", pack("pack.mcmeta", "{\"pack\":{\"pack_format\":75}}", T + "item/apple.png", "apple"));
		Path broken = tmp.resolve("Broken.zip");
		Files.write(broken, bytes("this is not a zip"));
		Path out = tmp.resolve("out");
		PackMerger.Result first = PackMerger.merge(List.of(good, broken), out, "Mashup", "d");
		PackMerger.Result second = PackMerger.merge(List.of(good), out, "Mashup", "d");
		assertEquals("Mashup.zip", first.file().getFileName().toString());
		assertEquals("Mashup (2).zip", second.file().getFileName().toString());
		assertEquals(1, first.warnings().size());
		assertEquals(1, first.packs());
		assertTrue(Files.size(first.file()) > 0);
		try (var list = Files.list(out)) {
			assertEquals(2, list.count(), "no temporary files are left behind");
		}
		assertThrows(IOException.class, () -> PackMerger.merge(List.of(broken), out, "Mashup", "d"));
	}
}
