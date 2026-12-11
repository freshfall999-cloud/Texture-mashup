package texturemashup.gui;

import net.minecraft.client.MinecraftClient;
import net.minecraft.client.texture.NativeImage;
import net.minecraft.client.texture.NativeImageBackedTexture;
import net.minecraft.util.Identifier;
import net.minecraft.util.Util;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Small preview pictures for the Styles screen.
 *
 * <p>Each one is read off the render thread, shrunk to thumbnail size and
 * only then handed to the game, and all of them are freed when the screen
 * closes, so previews never cost a frame or pile up in memory.
 */
final class Previews {
	/** A loaded thumbnail. */
	record Tex(Identifier id, int width, int height, long readyAt) {
	}

	private interface Source {
		NativeImage read() throws IOException;
	}

	private static final int MAX_SIDE = 96;
	private static final long MAX_BYTES = 16L << 20;
	private static int serial;

	private final MinecraftClient client = MinecraftClient.getInstance();
	private final Map<String, Tex> ready = new HashMap<>();
	private final Set<String> asked = new HashSet<>();
	private boolean closed;

	/** A texture file inside a pack; null until it has loaded (or for good if it cannot be read). */
	Tex pack(Path pack, String entry) {
		String key = pack + "|" + entry;
		Tex tex = ready.get(key);
		if (tex == null && asked.add(key)) load(key, () -> readPackFile(pack, entry));
		return tex;
	}

	/** A texture as the game shows it right now, with all enabled packs applied. */
	Tex current(String texture) {
		String key = "current|" + texture;
		Tex tex = ready.get(key);
		if (tex == null && asked.add(key)) {
			Identifier id = Identifier.ofVanilla("textures/" + texture + ".png");
			load(key, () -> {
				Optional<net.minecraft.resource.Resource> resource = client.getResourceManager().getResource(id);
				if (resource.isEmpty()) throw new IOException("missing");
				try (InputStream in = resource.get().getInputStream()) {
					return NativeImage.read(in);
				}
			});
		}
		return tex;
	}

	private void load(String key, Source source) {
		CompletableFuture.supplyAsync(() -> {
			try {
				return shrink(source.read());
			} catch (IOException | RuntimeException e) {
				return null;
			}
		}, Util.getIoWorkerExecutor()).thenAcceptAsync(image -> {
			if (image == null) return;
			if (closed) {
				image.close();
				return;
			}
			Identifier id = Identifier.of("texture_mashup", "preview/" + (serial++));
			client.getTextureManager().registerTexture(id, new NativeImageBackedTexture(() -> "Texture Mashup preview", image));
			ready.put(key, new Tex(id, image.getWidth(), image.getHeight(), Util.getMeasuringTimeMs()));
		}, client);
	}

	private static NativeImage readPackFile(Path pack, String entry) throws IOException {
		if (Files.isDirectory(pack)) {
			Path file = pack.resolve(entry).normalize();
			if (!file.startsWith(pack) || Files.size(file) > MAX_BYTES) throw new IOException("skipped");
			try (InputStream in = Files.newInputStream(file)) {
				return NativeImage.read(in);
			}
		}
		try (ZipFile zip = new ZipFile(pack.toFile())) {
			ZipEntry e = zip.getEntry(entry);
			if (e == null || e.getSize() > MAX_BYTES) throw new IOException("skipped");
			try (InputStream in = zip.getInputStream(e)) {
				return NativeImage.read(in);
			}
		}
	}

	/** Keeps the first frame of an animation and scales big pictures down. */
	private static NativeImage shrink(NativeImage image) {
		int w = image.getWidth();
		int h = image.getHeight();
		int frame = h > w && h % w == 0 ? w : h;
		int step = Math.max(1, (int) Math.ceil(Math.max(w, frame) / (double) MAX_SIDE));
		if (step == 1 && frame == h) return image;
		int sw = Math.max(1, w / step);
		int sh = Math.max(1, frame / step);
		try {
			NativeImage small = new NativeImage(sw, sh, false);
			for (int y = 0; y < sh; y++) {
				for (int x = 0; x < sw; x++) small.setColorArgb(x, y, image.getColorArgb(x * step, y * step));
			}
			return small;
		} finally {
			image.close();
		}
	}

	void close() {
		closed = true;
		for (Tex tex : ready.values()) client.getTextureManager().destroyTexture(tex.id());
		ready.clear();
	}
}
