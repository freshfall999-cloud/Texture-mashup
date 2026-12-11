package texturemashup.core;

import texturemashup.core.Categories.Category;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/** Looks through a pack once and notes which styles it has something for. */
public final class PackScan {
	public static final int PREVIEWS = 3;

	/** What a pack has for one style: how many files, and a few textures to show. */
	public record Style(int files, List<String> previews) {
	}

	/** A pack and its styles, by category id. Styles the pack has nothing for are absent. */
	public record Pack(Path path, String fileName, Map<String, Style> styles) {
	}

	private PackScan() {
	}

	/** Splits "overlay/assets/..." into the overlay folder and the rest; null when the file is in neither. */
	static String[] split(String name, Set<String> overlays) {
		if (name.startsWith("assets/")) return new String[] {"", name};
		int slash = name.indexOf('/');
		if (slash > 0 && name.startsWith("assets/", slash + 1) && overlays.contains(name.substring(0, slash))) {
			return new String[] {name.substring(0, slash + 1), name.substring(slash + 1)};
		}
		return null;
	}

	public static Pack scan(Path path) throws IOException {
		Map<String, Integer> counts = new HashMap<>();
		Map<String, TreeSet<String>> textures = new HashMap<>();
		// Texture key -> file, for the default namespace; a file outside an overlay wins.
		Map<String, String> byKey = new HashMap<>();
		try (PackSource source = PackSource.open(path)) {
			Set<String> overlays = source.overlays().keySet();
			for (String name : source.names()) {
				String[] parts = split(name, overlays);
				if (parts == null) continue;
				Category cat = Categories.of(parts[1]);
				if (cat == null) continue;
				counts.merge(cat.id(), 1, Integer::sum);
				if (!parts[1].endsWith(".png") || !parts[1].contains("/textures/")) continue;
				textures.computeIfAbsent(cat.id(), k -> new TreeSet<>()).add(name);
				if (parts[1].startsWith("assets/minecraft/textures/")) {
					String key = Categories.key(parts[1]);
					if (parts[0].isEmpty()) byKey.put(key, name);
					else byKey.putIfAbsent(key, name);
				}
			}
		}

		Map<String, Style> styles = new LinkedHashMap<>();
		for (Category cat : Categories.ALL) {
			Integer files = counts.get(cat.id());
			if (files == null) continue;
			List<String> previews = new ArrayList<>();
			for (String key : cat.previews()) {
				String file = byKey.get(key);
				if (file != null && previews.size() < PREVIEWS) previews.add(file);
			}
			for (String file : textures.getOrDefault(cat.id(), new TreeSet<>())) {
				if (previews.size() >= PREVIEWS) break;
				if (!previews.contains(file)) previews.add(file);
			}
			styles.put(cat.id(), new Style(files, Collections.unmodifiableList(previews)));
		}
		return new Pack(path, path.getFileName().toString(), Collections.unmodifiableMap(styles));
	}
}
