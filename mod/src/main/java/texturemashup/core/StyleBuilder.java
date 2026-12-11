package texturemashup.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import texturemashup.core.Categories.Category;

import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Turns the player's picks ("swords from this pack, sky from that one") into
 * a real resource pack folder. The game then loads it like any other pack, so
 * the picks cost nothing while playing.
 */
public final class StyleBuilder {
	/** Written into pack.mcmeta so the mod only ever replaces a folder it made itself. */
	static final String MARKER = "texture_mashup_styles";
	private static final int MAX_EXTRA_FILES = 20000;
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();

	public record Result(int files, int styles, List<String> warnings) {
	}

	private StyleBuilder() {
	}

	/** A pack that is being copied from. */
	private static final class Open {
		final PackSource source;
		final Map<String, JsonObject> overlays;
		final Set<String> styles = new HashSet<>();
		final Set<String> usedOverlays = new LinkedHashSet<>();
		final Deque<String> models = new ArrayDeque<>();
		final String tag;

		Open(PackSource source, int number) {
			this.source = source;
			this.overlays = source.overlays();
			this.tag = "tm" + number + "_";
		}
	}

	/**
	 * Writes the styles pack.
	 *
	 * @param picks category id to the pack that style is taken from
	 * @param dir   the pack folder to write; removed when there are no picks
	 * @param icon  pack.png for the folder, or null
	 */
	public static Result build(Map<String, Path> picks, Path dir, byte[] icon) throws IOException {
		if (Files.exists(dir) && !isOurs(dir)) {
			throw new IOException("\"" + dir.getFileName() + "\" already exists in your resourcepacks folder and was not made by this mod. Rename or remove it.");
		}
		List<String> warnings = new ArrayList<>();
		Map<Path, Open> open = new LinkedHashMap<>();
		Path temp = dir.resolveSibling(dir.getFileName() + ".tmp");
		deleteTree(temp);
		try {
			int styles = 0;
			for (Map.Entry<String, Path> pick : picks.entrySet()) {
				if (Categories.byId(pick.getKey()) == null) continue;
				Open pack = open.get(pick.getValue());
				if (pack == null) {
					try {
						pack = new Open(PackSource.open(pick.getValue()), open.size());
					} catch (IOException | RuntimeException e) {
						warnings.add(pick.getValue().getFileName() + " could not be read");
						continue;
					}
					open.put(pick.getValue(), pack);
				}
				pack.styles.add(pick.getKey());
				styles++;
			}
			if (styles == 0) {
				deleteTree(dir);
				return new Result(0, 0, warnings);
			}

			Set<String> written = new HashSet<>();
			// First every file that belongs to a picked style...
			for (Open pack : open.values()) {
				for (String name : pack.source.names()) {
					String[] parts = PackScan.split(name, pack.overlays.keySet());
					if (parts == null || unsafe(parts[1])) continue;
					Category cat = Categories.of(parts[1]);
					if (cat == null || !pack.styles.contains(cat.id())) continue;
					copy(pack, parts[0], parts[1], temp, written);
					if (isModel(parts[1])) pack.models.add(name);
				}
			}
			// ...then whatever those files' models need from the same pack: a
			// custom sword model is no use without the textures it points to.
			int extras = 0;
			for (Open pack : open.values()) {
				Set<String> seen = new HashSet<>(pack.models);
				while (!pack.models.isEmpty() && extras < MAX_EXTRA_FILES) {
					String model = pack.models.poll();
					String[] at = PackScan.split(model, pack.overlays.keySet());
					JsonElement json = pack.source.json(model);
					if (json == null || at == null) continue;
					Set<String> wanted = new LinkedHashSet<>();
					references(json, wanted, 0);
					for (String inner : wanted) {
						if (unsafe(inner)) continue;
						Category owner = Categories.of(inner);
						if (owner != null && picks.containsKey(owner.id())) continue; // a pick decides that file
						String prefix = pack.source.names().contains(at[0] + inner) ? at[0] : "";
						if (!pack.source.names().contains(prefix + inner)) continue;
						if (copy(pack, prefix, inner, temp, written)) extras++;
						if (isModel(inner) && seen.add(prefix + inner)) pack.models.add(prefix + inner);
					}
				}
			}

			JsonArray overlays = new JsonArray();
			for (Open pack : open.values()) {
				for (String overlay : pack.usedOverlays) {
					JsonObject entry = pack.overlays.get(overlay).deepCopy();
					entry.addProperty("directory", pack.tag + overlay);
					overlays.add(entry);
				}
			}
			JsonObject info = new JsonObject();
			info.addProperty("pack_format", 75);
			info.addProperty("min_format", 69);
			info.addProperty("max_format", 75);
			info.addProperty("description", "Your picks from Texture Mashup");
			JsonObject meta = new JsonObject();
			meta.add("pack", info);
			if (!overlays.isEmpty()) {
				JsonObject box = new JsonObject();
				box.add("entries", overlays);
				meta.add("overlays", box);
			}
			meta.addProperty(MARKER, true);
			Files.createDirectories(temp);
			Files.writeString(temp.resolve("pack.mcmeta"), GSON.toJson(meta), StandardCharsets.UTF_8);
			if (icon != null) Files.write(temp.resolve("pack.png"), icon);

			deleteTree(dir);
			try {
				Files.move(temp, dir, StandardCopyOption.ATOMIC_MOVE);
			} catch (IOException e) {
				Files.move(temp, dir);
			}
			return new Result(written.size(), styles, Collections.unmodifiableList(warnings));
		} catch (IOException | RuntimeException e) {
			deleteTree(temp);
			throw e;
		} finally {
			for (Open pack : open.values()) {
				try {
					pack.source.close();
				} catch (IOException ignored) {
					// only read from
				}
			}
		}
	}

	/** True when the folder is a styles pack this mod wrote earlier. */
	public static boolean isOurs(Path dir) {
		Path meta = dir.resolve("pack.mcmeta");
		if (!Files.isRegularFile(meta)) return false;
		try (Reader reader = Files.newBufferedReader(meta, StandardCharsets.UTF_8)) {
			JsonElement json = com.google.gson.JsonParser.parseReader(reader);
			return json.isJsonObject() && json.getAsJsonObject().has(MARKER);
		} catch (IOException | RuntimeException e) {
			return false;
		}
	}

	private static boolean isModel(String inner) {
		if (!inner.endsWith(".json")) return false;
		String[] parts = inner.split("/", 4);
		return parts.length == 4 && (parts[2].equals("models") || parts[2].equals("items") || parts[2].equals("blockstates"));
	}

	private static boolean unsafe(String inner) {
		if (inner.contains("\\") || inner.contains(":") || inner.startsWith("/")) return true;
		for (String part : inner.split("/")) {
			if (part.isEmpty() || part.equals("..") || part.equals(".")) return true;
		}
		return false;
	}

	/** Copies one file; returns false when that place is already taken. */
	private static boolean copy(Open pack, String prefix, String inner, Path root, Set<String> written) throws IOException {
		String overlay = prefix.isEmpty() ? "" : pack.tag + prefix;
		String out = overlay + inner;
		if (!written.add(out)) return false;
		Path target = root.resolve(out).normalize();
		if (!target.startsWith(root)) return false;
		Files.createDirectories(target.getParent());
		try (InputStream in = pack.source.open(prefix + inner)) {
			Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
		}
		if (!prefix.isEmpty()) pack.usedOverlays.add(prefix.substring(0, prefix.length() - 1));
		return true;
	}

	/** Collects the model and texture files a model, item definition or block state points to. */
	private static void references(JsonElement json, Set<String> out, int depth) {
		if (depth > 32) return;
		if (json.isJsonArray()) {
			for (JsonElement child : json.getAsJsonArray()) references(child, out, depth + 1);
			return;
		}
		if (!json.isJsonObject()) return;
		for (Map.Entry<String, JsonElement> e : json.getAsJsonObject().entrySet()) {
			JsonElement value = e.getValue();
			boolean text = value.isJsonPrimitive() && value.getAsJsonPrimitive().isString();
			if (text && (e.getKey().equals("parent") || e.getKey().equals("model"))) {
				String file = file(value.getAsString(), "models", ".json");
				if (file != null) out.add(file);
			} else if (e.getKey().equals("textures") && value.isJsonObject()) {
				for (JsonElement texture : value.getAsJsonObject().asMap().values()) {
					if (!texture.isJsonPrimitive() || !texture.getAsJsonPrimitive().isString()) continue;
					String file = file(texture.getAsString(), "textures", ".png");
					if (file == null) continue;
					out.add(file);
					out.add(file + ".mcmeta");
				}
			} else {
				references(value, out, depth + 1);
			}
		}
	}

	/** "minecraft:item/x" to "assets/minecraft/models/item/x.json"; null for "#layer0" style names. */
	private static String file(String id, String kind, String extension) {
		if (id.isEmpty() || id.startsWith("#")) return null;
		int colon = id.indexOf(':');
		String namespace = colon < 0 ? "minecraft" : id.substring(0, colon);
		String path = colon < 0 ? id : id.substring(colon + 1);
		if (namespace.isEmpty() || path.isEmpty() || namespace.contains("/")) return null;
		return "assets/" + namespace + "/" + kind + "/" + path + extension;
	}

	static void deleteTree(Path dir) throws IOException {
		if (!Files.exists(dir)) return;
		Files.walkFileTree(dir, new SimpleFileVisitor<>() {
			@Override
			public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
				Files.delete(file);
				return FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult postVisitDirectory(Path d, IOException e) throws IOException {
				if (e != null) throw e;
				Files.delete(d);
				return FileVisitResult.CONTINUE;
			}
		});
	}
}
