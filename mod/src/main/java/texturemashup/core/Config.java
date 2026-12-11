package texturemashup.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;

import java.io.IOException;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

/** What the mod remembers between sessions: the current picks and the saved presets. */
public final class Config {
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();

	/** Category id to the file name of the pack in the resourcepacks folder. */
	public Map<String, String> picks = new LinkedHashMap<>();
	/** Preset name to a set of picks. */
	public Map<String, Map<String, String>> presets = new LinkedHashMap<>();

	public static Config load(Path file) {
		if (Files.isRegularFile(file)) {
			try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
				Config config = GSON.fromJson(reader, Config.class);
				if (config != null) {
					if (config.picks == null) config.picks = new LinkedHashMap<>();
					if (config.presets == null) config.presets = new LinkedHashMap<>();
					config.presets.values().removeIf(v -> v == null);
					return config;
				}
			} catch (IOException | RuntimeException e) {
				// A broken file is replaced the next time something is saved.
			}
		}
		return new Config();
	}

	public void save(Path file) throws IOException {
		Files.createDirectories(file.getParent());
		Path temp = file.resolveSibling(file.getFileName() + ".tmp");
		Files.writeString(temp, GSON.toJson(this), StandardCharsets.UTF_8);
		Files.move(temp, file, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
	}
}
