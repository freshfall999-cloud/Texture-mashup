package texturemashup;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gui.screen.Screen;
import net.minecraft.client.gui.screen.pack.PackScreen;
import net.minecraft.client.gui.tooltip.Tooltip;
import net.minecraft.client.gui.widget.ButtonWidget;
import net.minecraft.client.toast.SystemToast;
import net.minecraft.resource.ResourcePackProfile;
import net.minecraft.text.Text;
import net.minecraft.text.TranslatableTextContent;
import net.minecraft.util.Util;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import texturemashup.core.PackMerger;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

/**
 * Adds an "Export mashup" button to the Resource Packs screen. It saves the
 * packs that are turned on, in their order, as one new resource pack.
 *
 * <p>Only packs from the player's own resourcepacks folder are merged.
 * Packs that are built into the game or into other mods are left alone.
 */
public class TextureMashupClient implements ClientModInitializer {
	private static final Logger LOGGER = LoggerFactory.getLogger("texture_mashup");
	private static final String FILE_PREFIX = "file/";
	private static final int BUTTON_WIDTH = 104;

	@Override
	public void onInitializeClient() {
		ScreenEvents.AFTER_INIT.register((client, screen, width, height) -> {
			if (!isResourcePackScreen(screen)) return;
			ButtonWidget button = ButtonWidget.builder(Text.translatable("texture_mashup.export"), b -> export(client, screen))
					.dimensions(width - BUTTON_WIDTH - 6, 6, BUTTON_WIDTH, 20)
					.tooltip(Tooltip.of(Text.translatable("texture_mashup.export.tooltip")))
					.build();
			Screens.getButtons(screen).add(button);
		});
	}

	/** The same screen class is used for data packs when making a world; skip that one. */
	private static boolean isResourcePackScreen(Screen screen) {
		return screen instanceof PackScreen
				&& screen.getTitle().getContent() instanceof TranslatableTextContent title
				&& "resourcePack.title".equals(title.getKey());
	}

	private static void export(MinecraftClient client, Screen screen) {
		// Closing the screen applies the list as it is shown, like pressing Done.
		screen.close();

		Path dir = client.getResourcePackDir().toAbsolutePath().normalize();
		List<Path> packs = new ArrayList<>();
		for (ResourcePackProfile profile : client.getResourcePackManager().getEnabledProfiles()) {
			String id = profile.getId();
			if (!id.startsWith(FILE_PREFIX)) continue;
			Path path = dir.resolve(id.substring(FILE_PREFIX.length())).normalize();
			if (path.startsWith(dir) && Files.exists(path)) packs.add(path);
		}
		if (packs.isEmpty()) {
			toast(client, Text.translatable("texture_mashup.none.title"), Text.translatable("texture_mashup.none.text"));
			return;
		}

		String name = "Mashup " + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH-mm-ss"));
		String description = "Mashup of " + packs.size() + (packs.size() == 1 ? " pack" : " packs");
		toast(client, Text.translatable("texture_mashup.working.title"), Text.translatable("texture_mashup.working.text", packs.size()));

		CompletableFuture.supplyAsync(() -> {
			try {
				return PackMerger.merge(packs, dir, name, description);
			} catch (Exception e) {
				throw new RuntimeException(e);
			}
		}, Util.getIoWorkerExecutor()).whenComplete((result, error) -> client.execute(() -> {
			if (error != null) {
				LOGGER.error("Could not export the mashup", error);
				Throwable cause = error.getCause() != null ? error.getCause() : error;
				toast(client, Text.translatable("texture_mashup.failed.title"), Text.literal(String.valueOf(cause.getMessage())));
				return;
			}
			for (String warning : result.warnings()) LOGGER.warn("Mashup export: {}", warning);
			LOGGER.info("Exported {} files from {} packs to {}", result.files(), result.packs(), result.file());
			toast(client, Text.translatable("texture_mashup.done.title"),
					Text.translatable("texture_mashup.done.text", result.file().getFileName().toString(), result.files(), result.packs()));
		}));
	}

	private static void toast(MinecraftClient client, Text title, Text text) {
		SystemToast.add(client.getToastManager(), SystemToast.Type.PERIODIC_NOTIFICATION, title, text);
	}
}
