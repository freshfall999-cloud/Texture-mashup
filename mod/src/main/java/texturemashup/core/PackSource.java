package texturemashup.core;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.stream.JsonReader;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** One resource pack that is read from: a zip file or a folder. */
public abstract class PackSource implements Closeable {
	private static final Pattern OVERLAY_NAME = Pattern.compile("[a-z0-9_-]+");

	public static PackSource open(Path path) throws IOException {
		return Files.isDirectory(path) ? new Folder(path) : new Zip(path);
	}

	/** Every file in the pack, with forward slashes. */
	public abstract Set<String> names();

	public abstract InputStream open(String name) throws IOException;

	@Override
	public abstract void close() throws IOException;

	/** A JSON file of the pack, or null when it is missing or broken. */
	public JsonElement json(String name) {
		if (!names().contains(name)) return null;
		try (InputStream in = open(name); Reader reader = new InputStreamReader(in, StandardCharsets.UTF_8)) {
			JsonReader json = new JsonReader(reader);
			json.setLenient(true);
			return JsonParser.parseReader(json);
		} catch (IOException | RuntimeException e) {
			return null;
		}
	}

	/**
	 * The pack's overlay folders (extra folders that replace files on some game
	 * versions), by folder name, each with its entry from pack.mcmeta.
	 */
	public Map<String, JsonObject> overlays() {
		Map<String, JsonObject> found = new LinkedHashMap<>();
		JsonElement meta = json("pack.mcmeta");
		if (meta == null || !meta.isJsonObject()) return found;
		JsonElement box = meta.getAsJsonObject().get("overlays");
		if (box == null || !box.isJsonObject()) return found;
		JsonElement list = box.getAsJsonObject().get("entries");
		if (list == null || !list.isJsonArray()) return found;
		for (JsonElement entry : list.getAsJsonArray()) {
			if (!entry.isJsonObject()) continue;
			JsonElement dir = entry.getAsJsonObject().get("directory");
			if (dir == null || !dir.isJsonPrimitive()) continue;
			String name = dir.getAsString();
			if (OVERLAY_NAME.matcher(name).matches()) found.putIfAbsent(name, entry.getAsJsonObject());
		}
		return found;
	}

	private static final class Zip extends PackSource {
		private final ZipFile zip;
		private final Map<String, ZipEntry> entries = new LinkedHashMap<>();

		Zip(Path path) throws IOException {
			zip = new ZipFile(path.toFile());
			Enumeration<? extends ZipEntry> all = zip.entries();
			while (all.hasMoreElements()) {
				ZipEntry e = all.nextElement();
				if (!e.isDirectory()) entries.putIfAbsent(e.getName().replace('\\', '/'), e);
			}
		}

		@Override
		public Set<String> names() {
			return entries.keySet();
		}

		@Override
		public InputStream open(String name) throws IOException {
			return zip.getInputStream(entries.get(name));
		}

		@Override
		public void close() throws IOException {
			zip.close();
		}
	}

	private static final class Folder extends PackSource {
		private final Map<String, Path> files = new LinkedHashMap<>();

		Folder(Path root) throws IOException {
			try (Stream<Path> walk = Files.walk(root)) {
				walk.filter(Files::isRegularFile).forEach(p -> files.put(root.relativize(p).toString().replace('\\', '/'), p));
			}
		}

		@Override
		public Set<String> names() {
			return files.keySet();
		}

		@Override
		public InputStream open(String name) throws IOException {
			return Files.newInputStream(files.get(name));
		}

		@Override
		public void close() {
		}
	}
}
