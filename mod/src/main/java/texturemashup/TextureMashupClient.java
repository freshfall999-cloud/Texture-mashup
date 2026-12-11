package texturemashup;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gui.screen.Screen;
import net.minecraft.client.gui.screen.pack.PackScreen;
import net.minecraft.client.gui.tooltip.Tooltip;
import net.minecraft.client.gui.widget.ButtonWidget;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.toast.SystemToast;
import net.minecraft.client.util.InputUtil;
import net.minecraft.resource.ResourcePackManager;
import net.minecraft.resource.ResourcePackProfile;
import net.minecraft.text.Text;
import net.minecraft.text.TranslatableTextContent;
import net.minecraft.util.Identifier;
import net.minecraft.util.Util;

import org.lwjgl.glfw.GLFW;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import texturemashup.core.Config;
import texturemashup.core.PackMerger;
import texturemashup.core.PackScan;
import texturemashup.core.StyleBuilder;
import texturemashup.gui.StudioScreen;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Texture Mashup: pick, style by style, which of your resource packs the game
 * should use (swords from one, sky from another), and save the result as one
 * resource pack.
 *
 * <p>Only packs from the player's own resourcepacks folder are used. The
 * picks become an ordinary resource pack on disk, so nothing runs per frame.
 */
public class TextureMashupClient implements ClientModInitializer {
	public static final String LIVE_NAME = "Mashup Styles";
	public static final String LIVE_ID = "file/" + LIVE_NAME;
	private static final Logger LOGGER = LoggerFactory.getLogger("texture_mashup");
	private static final String FILE_PREFIX = "file/";

	/** A pack from the resourcepacks folder and what it offers. */
	public record PackEntry(String fileName, String title, Path path, PackScan.Pack scan) {
	}

	private record Scanned(long modified, long size, PackScan.Pack pack) {
	}

	private static final Map<Path, Scanned> SCANS = new ConcurrentHashMap<>();
	private static Config config;
	private static CompletableFuture<Void> queue = CompletableFuture.completedFuture(null);

	@Override
	public void onInitializeClient() {
		KeyBinding open = KeyBindingHelper.registerKeyBinding(new KeyBinding("key.texture_mashup.open", InputUtil.Type.KEYSYM, GLFW.GLFW_KEY_M,
				KeyBinding.Category.create(Identifier.of("texture_mashup", "main"))));
		ClientTickEvents.END_CLIENT_TICK.register(client -> {
			while (open.wasPressed()) {
				if (client.currentScreen == null) client.setScreen(new StudioScreen(null));
			}
		});

		ScreenEvents.AFTER_INIT.register((client, screen, width, height) -> {
			if (!isResourcePackScreen(screen)) return;
			// Both buttons first close the pack list, which applies it like Done does.
			Screens.getButtons(screen).add(ButtonWidget.builder(Text.translatable("texture_mashup.styles"), b -> {
				screen.close();
				client.setScreen(new StudioScreen(client.currentScreen));
			}).dimensions(6, 6, 84, 20).tooltip(Tooltip.of(Text.translatable("texture_mashup.styles.tooltip"))).build());
			Screens.getButtons(screen).add(ButtonWidget.builder(Text.translatable("texture_mashup.export"), b -> {
				screen.close();
				apply(client, null, true);
			}).dimensions(width - 104 - 6, 6, 104, 20).tooltip(Tooltip.of(Text.translatable("texture_mashup.export.tooltip"))).build());
		});
	}

	/** The same screen class is used for data packs when making a world; skip that one. */
	private static boolean isResourcePackScreen(Screen screen) {
		return screen instanceof PackScreen
				&& screen.getTitle().getContent() instanceof TranslatableTextContent title
				&& "resourcePack.title".equals(title.getKey());
	}

	private static Path configFile() {
		return FabricLoader.getInstance().getConfigDir().resolve("texture_mashup.json");
	}

	public static synchronized Config config() {
		if (config == null) config = Config.load(configFile());
		return config;
	}

	public static void saveConfig() {
		try {
			config().save(configFile());
		} catch (IOException e) {
			LOGGER.warn("Could not save the Texture Mashup settings", e);
		}
	}

	public static Path packDir(MinecraftClient client) {
		return client.getResourcePackDir().toAbsolutePath().normalize();
	}

	/** A pack file name from the settings as a path, or null when it is not a pack in the folder. */
	private static Path resolve(Path dir, String fileName) {
		if (fileName == null || fileName.isEmpty() || fileName.equals(LIVE_NAME)) return null;
		Path path = dir.resolve(fileName).normalize();
		return path.startsWith(dir) && !path.equals(dir) && Files.exists(path) ? path : null;
	}

	/** Reads the player's packs off the render thread. Packs that did not change are not read again. */
	public static CompletableFuture<List<PackEntry>> readPacks(MinecraftClient client) {
		ResourcePackManager manager = client.getResourcePackManager();
		manager.scanPacks();
		Path dir = packDir(client);
		Map<Path, String> titles = new LinkedHashMap<>();
		for (ResourcePackProfile profile : manager.getProfiles()) {
			String id = profile.getId();
			if (!id.startsWith(FILE_PREFIX) || id.equals(LIVE_ID)) continue;
			Path path = resolve(dir, id.substring(FILE_PREFIX.length()));
			if (path == null) continue;
			String title = profile.getDisplayName().getString().replaceAll("§.", "").trim();
			if (title.toLowerCase(java.util.Locale.ROOT).endsWith(".zip")) title = title.substring(0, title.length() - 4);
			titles.put(path, title.isEmpty() ? path.getFileName().toString() : title);
		}
		return CompletableFuture.supplyAsync(() -> {
			List<PackEntry> packs = new ArrayList<>();
			for (Map.Entry<Path, String> e : titles.entrySet()) {
				Path path = e.getKey();
				try {
					PackScan.Pack scan;
					if (Files.isDirectory(path)) {
						scan = PackScan.scan(path);
					} else {
						BasicFileAttributes attrs = Files.readAttributes(path, BasicFileAttributes.class);
						Scanned known = SCANS.get(path);
						if (known == null || known.modified() != attrs.lastModifiedTime().toMillis() || known.size() != attrs.size()) {
							known = new Scanned(attrs.lastModifiedTime().toMillis(), attrs.size(), PackScan.scan(path));
							SCANS.put(path, known);
						}
						scan = known.pack();
					}
					packs.add(new PackEntry(path.getFileName().toString(), e.getValue(), path, scan));
				} catch (IOException | RuntimeException error) {
					LOGGER.warn("Could not read the pack {}", path.getFileName(), error);
				}
			}
			packs.sort(Comparator.comparing(PackEntry::title, String.CASE_INSENSITIVE_ORDER));
			return packs;
		}, Util.getIoWorkerExecutor());
	}

	/**
	 * Applies picks and, if asked, saves everything that is turned on as one pack.
	 *
	 * @param picks  category id to pack file name; null keeps the picks as they are
	 * @param export also write a "Mashup ..." zip of all enabled packs plus the picks
	 */
	public static void apply(MinecraftClient client, Map<String, String> picks, boolean export) {
		boolean changed = picks != null && !picks.equals(config().picks);
		if (changed) {
			config().picks = new LinkedHashMap<>(picks);
			saveConfig();
		}
		Path dir = packDir(client);
		Path live = dir.resolve(LIVE_NAME);
		Map<String, Path> sources = new LinkedHashMap<>();
		for (Map.Entry<String, String> e : config().picks.entrySet()) {
			Path path = resolve(dir, e.getValue());
			if (path != null) sources.put(e.getKey(), path);
		}

		List<Path> enabled = new ArrayList<>();
		for (ResourcePackProfile profile : client.getResourcePackManager().getEnabledProfiles()) {
			String id = profile.getId();
			if (!id.startsWith(FILE_PREFIX) || id.equals(LIVE_ID)) continue;
			Path path = resolve(dir, id.substring(FILE_PREFIX.length()));
			if (path != null) enabled.add(path);
		}
		if (export && enabled.isEmpty() && sources.isEmpty()) {
			toast(client, Text.translatable("texture_mashup.none.title"), Text.translatable("texture_mashup.none.text"));
			return;
		}
		if (!changed && !export) return;
		toast(client, Text.translatable(export ? "texture_mashup.working.title" : "texture_mashup.applying.title"),
				Text.translatable(export ? "texture_mashup.working.text" : "texture_mashup.applying.text"));

		String name = "Mashup " + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH-mm-ss"));
		byte[] icon = icon();
		queue = queue.handle((ok, ignored) -> null).thenApplyAsync(ignored -> {
			try {
				StyleBuilder.Result styles = changed || !sources.isEmpty() && !Files.exists(live) ? StyleBuilder.build(sources, live, icon) : null;
				if (styles != null) {
					for (String warning : styles.warnings()) LOGGER.warn("Styles: {}", warning);
					LOGGER.info("Wrote {} files for {} styles to {}", styles.files(), styles.styles(), live);
				}
				PackMerger.Result merged = null;
				if (export) {
					List<Path> all = new ArrayList<>(enabled);
					if (Files.exists(live)) all.add(live);
					merged = PackMerger.merge(all, dir, name, "Mashup of " + all.size() + (all.size() == 1 ? " pack" : " packs"));
					for (String warning : merged.warnings()) LOGGER.warn("Mashup export: {}", warning);
					LOGGER.info("Exported {} files from {} packs to {}", merged.files(), merged.packs(), merged.file());
				}
				return new Object[] {styles, merged};
			} catch (Exception e) {
				throw new RuntimeException(e);
			}
		}, Util.getIoWorkerExecutor()).handleAsync((done, error) -> {
			if (error != null) {
				Throwable cause = error;
				while (cause.getCause() != null && (cause instanceof RuntimeException)) cause = cause.getCause();
				LOGGER.error("Texture Mashup could not finish", cause);
				SystemToast.hide(client.getToastManager(), SystemToast.Type.PERIODIC_NOTIFICATION);
				client.getToastManager().add(SystemToast.create(client, SystemToast.Type.PACK_LOAD_FAILURE,
						Text.translatable("texture_mashup.failed.title"), Text.literal(String.valueOf(cause.getMessage()))));
				return null;
			}
			if (done[0] != null) activate(client, Files.exists(live));
			if (done[1] instanceof PackMerger.Result merged) {
				toast(client, Text.translatable("texture_mashup.done.title"), Text.translatable("texture_mashup.done.text", merged.file().getFileName().toString()));
			} else if (done[0] instanceof StyleBuilder.Result styles) {
				boolean any = styles.styles() > 0;
				toast(client, Text.translatable(any ? "texture_mashup.applied.title" : "texture_mashup.cleared.title"),
						Text.translatable(any ? "texture_mashup.applied.text" : "texture_mashup.cleared.text"));
			}
			return null;
		}, client);
	}

	/** Puts the styles pack on top of the enabled packs (or takes it off) and reloads once. */
	private static void activate(MinecraftClient client, boolean present) {
		ResourcePackManager manager = client.getResourcePackManager();
		boolean was = manager.getEnabledIds().contains(LIVE_ID);
		manager.scanPacks();
		List<String> enabled = new ArrayList<>(manager.getEnabledIds());
		enabled.remove(LIVE_ID);
		boolean now = present && manager.hasProfile(LIVE_ID);
		if (now) enabled.add(LIVE_ID);
		manager.setEnabledProfiles(enabled);
		List<String> before = List.copyOf(client.options.resourcePacks);
		client.options.refreshResourcePacks(manager); // reloads when the list changed
		if (before.equals(client.options.resourcePacks) && (was || now)) client.reloadResources();
	}

	private static byte[] icon() {
		try (InputStream in = TextureMashupClient.class.getResourceAsStream("/assets/texture_mashup/icon.png")) {
			return in == null ? null : in.readAllBytes();
		} catch (IOException e) {
			return null;
		}
	}

	private static void toast(MinecraftClient client, Text title, Text text) {
		// The newest message replaces the one before it, instead of piling up.
		SystemToast.hide(client.getToastManager(), SystemToast.Type.PERIODIC_NOTIFICATION);
		client.getToastManager().add(SystemToast.create(client, SystemToast.Type.PERIODIC_NOTIFICATION, title, text));
	}
}
