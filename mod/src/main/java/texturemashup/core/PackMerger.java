package texturemashup.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Merges several resource packs into one zip, the way the game layers them:
 * a higher pack wins wherever two packs have the same file.
 *
 * <p>Plain Java with no game classes, so it can be tested on its own.
 */
public final class PackMerger {
	private static final Pattern JUNK = Pattern.compile("(^|/)(__MACOSX/|\\.git/|\\.DS_Store$|Thumbs\\.db$|desktop\\.ini$)", Pattern.CASE_INSENSITIVE);
	private static final Pattern LANG = Pattern.compile("^assets/[^/]+/lang/[^/]+\\.json$");
	private static final Pattern ATLAS = Pattern.compile("^assets/[^/]+/atlases/[^/]+\\.json$");
	private static final String ANIMATION = ".png.mcmeta";
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();

	private PackMerger() {
	}

	/** What a merge produced. */
	public record Result(Path file, int files, int packs, List<String> warnings) {
	}

	private static boolean skip(String name) {
		if (name.isEmpty() || name.startsWith("/") || name.equals("pack.mcmeta") || name.equals("pack.png")) return true;
		for (String part : name.split("/")) {
			if (part.equals("..")) return true;
		}
		return JUNK.matcher(name).find();
	}

	/**
	 * Merges packs into a new zip inside {@code outDir}.
	 *
	 * @param lowToHigh   the packs in the game's order: later packs win
	 * @param outDir      folder to write the zip into
	 * @param name        file name of the new pack, without ".zip"
	 * @param description text shown under the pack in the game's pack list
	 */
	public static Result merge(List<Path> lowToHigh, Path outDir, String name, String description) throws IOException {
		List<String> warnings = new ArrayList<>();
		List<PackSource> highToLow = new ArrayList<>();
		try {
			for (Path path : lowToHigh) {
				try {
					highToLow.add(0, PackSource.open(path));
				} catch (IOException | RuntimeException e) {
					warnings.add(path.getFileName() + " could not be read and was left out");
				}
			}
			if (highToLow.isEmpty()) throw new IOException("None of the packs could be read");

			// Every file comes from the highest pack that has it.
			Map<String, PackSource> winner = new TreeMap<>();
			for (PackSource source : highToLow) {
				for (String file : source.names()) {
					if (!skip(file) && !file.endsWith(ANIMATION)) winner.putIfAbsent(file, source);
				}
			}
			// Animation settings only make sense next to the texture they were
			// written for, so they follow that texture's pack.
			for (PackSource source : highToLow) {
				for (String file : source.names()) {
					if (!file.endsWith(ANIMATION) || skip(file)) continue;
					PackSource texture = winner.get(file.substring(0, file.length() - ".mcmeta".length()));
					if (texture == null || texture == source) winner.putIfAbsent(file, source);
				}
			}

			Files.createDirectories(outDir);
			Path target = freeName(outDir, name);
			Path temp = outDir.resolve(target.getFileName() + ".tmp");
			int count = 0;
			try (OutputStream out = Files.newOutputStream(temp); ZipOutputStream zip = new ZipOutputStream(out, StandardCharsets.UTF_8)) {
				zip.putNextEntry(new ZipEntry("pack.mcmeta"));
				zip.write(GSON.toJson(packInfo(highToLow, description)).getBytes(StandardCharsets.UTF_8));
				zip.closeEntry();
				count++;

				for (PackSource source : highToLow) {
					if (!source.names().contains("pack.png")) continue;
					zip.putNextEntry(new ZipEntry("pack.png"));
					try (InputStream in = source.open("pack.png")) {
						in.transferTo(zip);
					}
					zip.closeEntry();
					count++;
					break;
				}

				for (Map.Entry<String, PackSource> e : winner.entrySet()) {
					String file = e.getKey();
					byte[] merged = null;
					if (LANG.matcher(file).matches()) merged = mergeLanguage(highToLow, file);
					else if (ATLAS.matcher(file).matches()) merged = mergeAtlas(highToLow, file);
					zip.putNextEntry(new ZipEntry(file));
					if (merged != null) {
						zip.write(merged);
					} else {
						try (InputStream in = e.getValue().open(file)) {
							in.transferTo(zip);
						}
					}
					zip.closeEntry();
					count++;
				}
			} catch (IOException | RuntimeException e) {
				Files.deleteIfExists(temp);
				throw e;
			}
			Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING);
			return new Result(target, count, highToLow.size(), Collections.unmodifiableList(warnings));
		} finally {
			for (PackSource source : highToLow) {
				try {
					source.close();
				} catch (IOException ignored) {
					// nothing more to do with a pack we only read from
				}
			}
		}
	}

	private static Path freeName(Path dir, String name) {
		String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "").trim();
		if (clean.isEmpty()) clean = "Mashup";
		Path file = dir.resolve(clean + ".zip");
		for (int n = 2; Files.exists(file); n++) file = dir.resolve(clean + " (" + n + ").zip");
		return file;
	}

	/** pack.mcmeta for the result: the top pack's settings with a new description. */
	private static JsonObject packInfo(List<PackSource> highToLow, String description) {
		JsonObject meta = null;
		JsonArray overlays = new JsonArray();
		Set<String> seen = new HashSet<>();
		for (PackSource source : highToLow) {
			JsonElement json = source.json("pack.mcmeta");
			if (json == null || !json.isJsonObject()) continue;
			JsonObject obj = json.getAsJsonObject();
			if (meta == null && obj.has("pack") && obj.get("pack").isJsonObject()) meta = obj.deepCopy();
			// Version-specific overlay folders of every pack keep working.
			if (obj.has("overlays") && obj.get("overlays").isJsonObject()) {
				JsonElement list = obj.getAsJsonObject("overlays").get("entries");
				if (list != null && list.isJsonArray()) {
					for (JsonElement entry : list.getAsJsonArray()) {
						if (!entry.isJsonObject() || !entry.getAsJsonObject().has("directory")) continue;
						if (seen.add(entry.getAsJsonObject().get("directory").toString())) overlays.add(entry);
					}
				}
			}
		}
		if (meta == null) {
			meta = new JsonObject();
			JsonObject pack = new JsonObject();
			pack.addProperty("pack_format", 75);
			pack.addProperty("min_format", 69);
			pack.addProperty("max_format", 75);
			meta.add("pack", pack);
		}
		meta.getAsJsonObject("pack").addProperty("description", description);
		if (!overlays.isEmpty()) {
			JsonObject box = new JsonObject();
			box.add("entries", overlays);
			meta.add("overlays", box);
		}
		return meta;
	}

	/** Language files add up: every pack's lines are kept, the higher pack wins a clash. */
	private static byte[] mergeLanguage(List<PackSource> highToLow, String file) {
		JsonObject merged = new JsonObject();
		int found = 0;
		for (int i = highToLow.size() - 1; i >= 0; i--) {
			JsonElement json = highToLow.get(i).json(file);
			if (json == null || !json.isJsonObject()) continue;
			found++;
			for (Map.Entry<String, JsonElement> e : json.getAsJsonObject().entrySet()) merged.add(e.getKey(), e.getValue());
		}
		return found > 1 ? GSON.toJson(merged).getBytes(StandardCharsets.UTF_8) : null;
	}

	/** Atlas files add up too: the lists of texture sources are joined. */
	private static byte[] mergeAtlas(List<PackSource> highToLow, String file) {
		JsonObject top = null;
		JsonArray sources = new JsonArray();
		int found = 0;
		for (int i = highToLow.size() - 1; i >= 0; i--) {
			JsonElement json = highToLow.get(i).json(file);
			if (json == null || !json.isJsonObject()) continue;
			found++;
			top = json.getAsJsonObject();
			JsonElement list = top.get("sources");
			if (list != null && list.isJsonArray()) sources.addAll(list.getAsJsonArray());
		}
		if (found < 2) return null;
		JsonObject merged = top.deepCopy();
		merged.add("sources", sources);
		return GSON.toJson(merged).getBytes(StandardCharsets.UTF_8);
	}
}
