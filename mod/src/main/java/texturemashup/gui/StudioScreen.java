package texturemashup.gui;

import net.minecraft.client.gl.RenderPipelines;
import net.minecraft.client.gui.Click;
import net.minecraft.client.gui.DrawContext;
import net.minecraft.client.gui.screen.Screen;
import net.minecraft.client.gui.widget.TextFieldWidget;
import net.minecraft.client.input.KeyInput;
import net.minecraft.client.sound.PositionedSoundInstance;
import net.minecraft.sound.SoundEvents;
import net.minecraft.text.Text;
import net.minecraft.util.Util;

import org.lwjgl.glfw.GLFW;

import texturemashup.TextureMashupClient;
import texturemashup.TextureMashupClient.PackEntry;
import texturemashup.core.Categories;
import texturemashup.core.Categories.Category;
import texturemashup.core.PackScan;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The Styles screen: a list of styles on the left, and for the chosen style
 * one card per pack that has something for it.
 *
 * <p>Everything is drawn with flat rectangles, text and small thumbnails.
 * Movement is eased by frame time, so it stays smooth at any frame rate, and
 * nothing here runs once the screen is closed.
 */
public class StudioScreen extends Screen {
	private static final String PRESETS = "presets";

	private static final int DIM = 0xA0080A0E;
	private static final int PANEL = 0xF414161B;
	private static final int SIDE = 0xFF101216;
	private static final int LINE = 0x16FFFFFF;
	private static final int CARD = 0xFF1C1F26;
	private static final int CARD_HOVER = 0xFF282C36;
	private static final int ACCENT = 0xFFFFC857;
	private static final int ON_ACCENT = 0xFF1A1405;
	private static final int TEXT = 0xFFF2F3F5;
	private static final int MUTED = 0xFF9BA1AC;
	private static final int FAINT = 0xFF5D626C;
	private static final int DANGER = 0xFFFF7A6B;

	private static final int HEAD = 24;
	private static final int FOOT = 28;
	private static final int SIDE_W = 128;
	private static final int ROW = 15;
	private static final int ICON = 24;

	/** Somewhere to click, noted while drawing. */
	private record Hit(String key, int x, int y, int w, int h, Runnable action) {
	}

	/** A scroll position that glides to where the wheel sent it. */
	private static final class Scroll {
		float value;
		float target;
		float max;

		void by(double amount) {
			target = clamp((float) (target - amount * 30), 0, max);
		}

		void update(float dt, float newMax) {
			max = Math.max(0, newMax);
			target = clamp(target, 0, max);
			value = glide(value, target, dt, 16);
			if (Math.abs(value - target) < 0.05f) value = target;
		}

		void reset() {
			value = 0;
			target = 0;
		}
	}

	private final Screen parent;
	private final Previews previews = new Previews();
	private final Map<String, String> picks = new LinkedHashMap<>();
	private final Map<String, Float> glow = new HashMap<>();
	private final List<Hit> hits = new ArrayList<>();
	private final Scroll sideScroll = new Scroll();
	private final Scroll mainScroll = new Scroll();

	private List<PackEntry> packs;
	private boolean failed;
	private String page = Categories.ALL.get(0).id();
	private TextFieldWidget nameField;
	private String typedName = "";

	private int px;
	private int py;
	private int pw;
	private int ph;
	private float open;
	private float pageIn;
	private float marker = Float.NaN;
	private long last;
	private boolean reveal = true;

	// Only valid while drawing a frame.
	private DrawContext ctx;
	private float dt;
	private float alpha = 1;
	private int mouseX;
	private int mouseY;
	private int clipTop;
	private int clipBottom;
	private String tooltip;

	public StudioScreen(Screen parent) {
		super(Text.translatable("texture_mashup.title"));
		this.parent = parent;
		picks.putAll(TextureMashupClient.config().picks);
	}

	@Override
	protected void init() {
		pw = Math.min(width - 12, 600);
		ph = Math.min(height - 12, 340);
		px = (width - pw) / 2;
		py = (height - ph) / 2;
		nameField = new TextFieldWidget(textRenderer, 0, 0, 130, 16, Text.translatable("texture_mashup.preset.name"));
		nameField.setMaxLength(32);
		nameField.setPlaceholder(Text.translatable("texture_mashup.preset.name"));
		nameField.setText(typedName);
		nameField.setChangedListener(text -> typedName = text);
		nameField.visible = false;
		addDrawableChild(nameField);
		if (packs == null && !failed) {
			TextureMashupClient.readPacks(client).whenCompleteAsync((found, error) -> {
				if (error != null) failed = true;
				packs = found == null ? List.of() : found;
			}, client);
		}
	}

	// ---------------------------------------------------------------- state

	private PackEntry pack(String fileName) {
		if (packs == null || fileName == null) return null;
		for (PackEntry p : packs) {
			if (p.fileName().equals(fileName)) return p;
		}
		return null;
	}

	private List<PackEntry> offering(String category) {
		List<PackEntry> list = new ArrayList<>();
		if (packs != null) {
			for (PackEntry p : packs) {
				if (p.scan().styles().containsKey(category)) list.add(p);
			}
		}
		return list;
	}

	private void show(String id) {
		if (id.equals(page)) return;
		page = id;
		reveal = true;
		pageIn = 0;
		mainScroll.reset();
		if (nameField != null) nameField.setFocused(false);
	}

	/** Picks a pack for a style; null goes back to "no change". For the buttons and for tests. */
	public void pick(String category, String fileName) {
		if (fileName == null) picks.remove(category);
		else picks.put(category, fileName);
	}

	private void savePreset() {
		if (picks.isEmpty()) return;
		Map<String, Map<String, String>> presets = TextureMashupClient.config().presets;
		String name = typedName.trim();
		for (int n = presets.size() + 1; name.isEmpty(); n++) {
			if (!presets.containsKey("Preset " + n)) name = "Preset " + n;
		}
		presets.put(name, new LinkedHashMap<>(picks));
		TextureMashupClient.saveConfig();
		nameField.setText("");
	}

	private void finish(boolean export) {
		TextureMashupClient.apply(client, picks, export);
		client.setScreen(parent);
	}

	@Override
	public void close() {
		finish(false);
	}

	@Override
	public void removed() {
		previews.close();
	}

	@Override
	public boolean shouldPause() {
		return false;
	}

	// ---------------------------------------------------------------- input

	@Override
	public boolean mouseClicked(Click click, boolean doubled) {
		if (super.mouseClicked(click, doubled)) return true;
		if (nameField != null) nameField.setFocused(false);
		if (click.button() != 0) return false;
		for (int i = hits.size() - 1; i >= 0; i--) {
			Hit hit = hits.get(i);
			if (click.x() >= hit.x() && click.x() < hit.x() + hit.w() && click.y() >= hit.y() && click.y() < hit.y() + hit.h()) {
				client.getSoundManager().play(PositionedSoundInstance.ui(SoundEvents.UI_BUTTON_CLICK, 1.0F));
				hit.action().run();
				return true;
			}
		}
		return false;
	}

	@Override
	public boolean mouseScrolled(double x, double y, double horizontal, double vertical) {
		(x < px + SIDE_W ? sideScroll : mainScroll).by(vertical);
		return true;
	}

	@Override
	public boolean keyPressed(KeyInput input) {
		boolean typing = nameField != null && nameField.isFocused();
		if (typing && (input.key() == GLFW.GLFW_KEY_ENTER || input.key() == GLFW.GLFW_KEY_KP_ENTER)) {
			savePreset();
			return true;
		}
		if (!typing && (input.key() == GLFW.GLFW_KEY_DOWN || input.key() == GLFW.GLFW_KEY_UP)) {
			List<String> pages = pages();
			int at = pages.indexOf(page) + (input.key() == GLFW.GLFW_KEY_DOWN ? 1 : -1);
			show(pages.get(clamp(at, 0, pages.size() - 1)));
			return true;
		}
		return super.keyPressed(input);
	}

	private static List<String> pages() {
		List<String> pages = new ArrayList<>();
		for (Category c : Categories.ALL) pages.add(c.id());
		pages.add(PRESETS);
		return pages;
	}

	/** Middle of something clickable, by its key; null when it is not on screen. Used by the in-game test. */
	public int[] center(String key) {
		for (Hit hit : hits) {
			if (hit.key().equals(key)) return new int[] {hit.x() + hit.w() / 2, hit.y() + hit.h() / 2};
		}
		return null;
	}

	public boolean ready() {
		return packs != null;
	}

	// -------------------------------------------------------------- drawing

	private static float clamp(float v, float min, float max) {
		return v < min ? min : Math.min(v, max);
	}

	private static int clamp(int v, int min, int max) {
		return v < min ? min : Math.min(v, max);
	}

	/** Moves a value towards its target; the same speed at any frame rate. */
	private static float glide(float value, float target, float dt, float speed) {
		return value + (target - value) * (1 - (float) Math.exp(-speed * dt));
	}

	private static float ease(float t) {
		float u = 1 - clamp(t, 0, 1);
		return 1 - u * u * u;
	}

	private static int mix(int a, int b, float t) {
		t = clamp(t, 0, 1);
		int out = 0;
		for (int shift = 0; shift < 32; shift += 8) {
			int ca = a >>> shift & 0xFF;
			int cb = b >>> shift & 0xFF;
			out |= Math.round(ca + (cb - ca) * t) << shift;
		}
		return out;
	}

	private int faded(int color) {
		return faded(color, 1);
	}

	private int faded(int color, float extra) {
		int a = Math.round((color >>> 24) * clamp(alpha * extra, 0, 1));
		return a << 24 | color & 0xFFFFFF;
	}

	private void fill(int x, int y, int w, int h, int color) {
		int c = faded(color);
		if (w > 0 && h > 0 && c >>> 24 != 0) ctx.fill(x, y, x + w, y + h, c);
	}

	/** A rectangle with its corner pixels left out, which reads as slightly rounded. */
	private void box(int x, int y, int w, int h, int color) {
		fill(x + 1, y, w - 2, 1, color);
		fill(x, y + 1, w, h - 2, color);
		fill(x + 1, y + h - 1, w - 2, 1, color);
	}

	private void outline(int x, int y, int w, int h, int color) {
		fill(x + 1, y, w - 2, 1, color);
		fill(x + 1, y + h - 1, w - 2, 1, color);
		fill(x, y + 1, 1, h - 2, color);
		fill(x + w - 1, y + 1, 1, h - 2, color);
	}

	private void text(String s, int x, int y, int color) {
		int c = faded(color);
		if (c >>> 24 > 8) ctx.drawText(textRenderer, s, x, y, c, false);
	}

	private String fit(String s, int width) {
		if (textRenderer.getWidth(s) <= width) return s;
		return textRenderer.trimToWidth(s, Math.max(0, width - textRenderer.getWidth("..."))) + "...";
	}

	/** Notes a clickable area (cut to the current scroll window) and says whether the mouse is on it. */
	private boolean zone(String key, int x, int y, int w, int h, Runnable action) {
		int top = Math.max(y, clipTop);
		int bottom = Math.min(y + h, clipBottom);
		if (bottom <= top) return false;
		hits.add(new Hit(key, x, top, w, bottom - top, action));
		return mouseX >= x && mouseX < x + w && mouseY >= top && mouseY < bottom;
	}

	/** A 0..1 amount for an element that eases in while {@code on} and back out after. */
	private float glow(String key, boolean on) {
		float now = glide(glow.getOrDefault(key, 0f), on ? 1 : 0, dt, 14);
		if (now < 0.004f && !on) glow.remove(key);
		else glow.put(key, now);
		return now;
	}

	private void unclip() {
		clipTop = 0;
		clipBottom = height;
	}

	@Override
	public void renderBackground(DrawContext context, int mx, int my, float delta) {
		// No blur: the plain dim is free, and the world keeps its frame rate.
		if (client.world == null) renderPanoramaBackground(context, delta);
		context.fill(0, 0, width, height, Math.round((DIM >>> 24) * ease(open)) << 24 | DIM & 0xFFFFFF);
	}

	@Override
	public void render(DrawContext context, int mx, int my, float delta) {
		long now = Util.getMeasuringTimeMs();
		dt = last == 0 ? 0.016f : clamp((now - last) / 1000f, 0, 0.1f);
		last = now;
		open = glide(open, 1, dt, 11);
		if (open > 0.995f) open = 1;
		pageIn = glide(pageIn, 1, dt, 13);
		ctx = context;
		mouseX = mx;
		mouseY = my;
		tooltip = null;
		hits.clear();
		unclip();

		alpha = ease(open);
		context.getMatrices().pushMatrix();
		context.getMatrices().translate(0, (1 - ease(open)) * 8);

		fill(px - 1, py - 1, pw + 2, ph + 2, 0x50000000);
		box(px, py, pw, ph, PANEL);
		box(px, py + HEAD, SIDE_W, ph - HEAD - FOOT, SIDE);
		fill(px, py + HEAD, pw, 1, LINE);
		fill(px, py + ph - FOOT, pw, 1, LINE);
		fill(px + SIDE_W, py + HEAD, 1, ph - HEAD - FOOT, LINE);

		header();
		sidebar();
		footer();

		float in = ease(pageIn);
		alpha = ease(open) * in;
		context.getMatrices().pushMatrix();
		context.getMatrices().translate((1 - in) * 6, 0);
		int cx = px + SIDE_W + 1;
		int cw = pw - SIDE_W - 1;
		int top = py + HEAD + 1;
		int bottom = py + ph - FOOT;
		if (packs == null) message(cx, cw, top, bottom, Text.translatable("texture_mashup.reading").getString() + ".".repeat((int) (now / 350 % 4)), null);
		else if (packs.isEmpty()) noPacks(cx, cw, top, bottom);
		else if (page.equals(PRESETS)) presets(cx, cw, top, bottom);
		else cards(cx, cw, top, bottom);
		nameField.visible = packs != null && !packs.isEmpty() && page.equals(PRESETS);
		context.getMatrices().popMatrix();
		alpha = 1;

		super.render(context, mx, my, delta);
		context.getMatrices().popMatrix();
		if (tooltip != null) context.drawTooltip(Text.literal(tooltip), mx, my);
		ctx = null;
	}

	private void header() {
		String name = title.getString();
		text(name, px + 10, py + 8, ACCENT);
		text(Text.translatable("texture_mashup.subtitle").getString(), px + 16 + textRenderer.getWidth(name), py + 8, MUTED);
		if (packs != null) {
			String count = Text.translatable("texture_mashup.packs", packs.size()).getString();
			text(count, px + pw - 10 - textRenderer.getWidth(count), py + 8, FAINT);
		}
	}

	private void sidebar() {
		int top = py + HEAD + 1;
		int bottom = py + ph - FOOT;
		int listBottom = bottom - ROW - 9;
		int view = listBottom - top;
		int index = -1;
		for (int i = 0; i < Categories.ALL.size(); i++) {
			if (Categories.ALL.get(i).id().equals(page)) index = i;
		}
		if (reveal && index >= 0) {
			// Keep the chosen style in view, for example when moving with the arrow keys.
			sideScroll.target = clamp(sideScroll.target, index * ROW + ROW + 8 - view, index * ROW);
		}
		reveal = false;
		sideScroll.update(dt, Categories.ALL.size() * ROW + 8 - view);
		clipTop = top;
		clipBottom = listBottom;
		ctx.enableScissor(px, top, px + SIDE_W, listBottom);

		float shown = glow("marker", index >= 0);
		if (index >= 0) marker = Float.isNaN(marker) ? index * ROW : glide(marker, index * ROW, dt, 18);
		if (!Float.isNaN(marker) && shown > 0.01f) {
			ctx.getMatrices().pushMatrix();
			ctx.getMatrices().translate(0, top + 4 + marker - sideScroll.value);
			box(px + 4, 0, SIDE_W - 8, ROW, mix(0x00FFFFFF, 0x18FFFFFF, shown));
			fill(px + 4, 3, 2, ROW - 6, mix(0x00FFC857, ACCENT, shown));
			ctx.getMatrices().popMatrix();
		}

		int scroll = Math.round(sideScroll.value);
		for (int i = 0; i < Categories.ALL.size(); i++) {
			Category category = Categories.ALL.get(i);
			String id = category.id();
			int y = top + 4 + i * ROW - scroll;
			if (y + ROW < top || y > listBottom) continue;
			boolean hover = zone("page:" + id, px + 4, y, SIDE_W - 8, ROW, () -> show(id));
			float lit = Math.max(glow("page:" + id, hover), id.equals(page) ? 1 : 0);
			int available = offering(id).size();
			boolean picked = picks.containsKey(id);
			text(fit(category.label(), SIDE_W - 30), px + 12, y + 4, mix(picked ? ACCENT : available > 0 ? MUTED : FAINT, picked ? ACCENT : TEXT, lit));
			if (picked) {
				box(px + SIDE_W - 14, y + 5, 5, 5, ACCENT);
			} else if (available > 0) {
				String n = String.valueOf(available);
				text(n, px + SIDE_W - 9 - textRenderer.getWidth(n), y + 4, FAINT);
			}
		}
		ctx.disableScissor();
		unclip();
		scrollbar(px + SIDE_W - 3, top, listBottom, sideScroll);

		// Presets stay in reach below the list.
		int y = listBottom + 5;
		fill(px + 8, listBottom, SIDE_W - 16, 1, LINE);
		boolean hover = zone("page:" + PRESETS, px + 4, y, SIDE_W - 8, ROW, () -> show(PRESETS));
		float on = glow("page:presets#on", page.equals(PRESETS));
		float lit = Math.max(glow("page:" + PRESETS, hover), on);
		box(px + 4, y, SIDE_W - 8, ROW, mix(0x00FFFFFF, 0x18FFFFFF, on));
		fill(px + 4, y + 3, 2, ROW - 6, mix(0x00FFC857, ACCENT, on));
		text(Text.translatable("texture_mashup.presets").getString(), px + 12, y + 4, mix(MUTED, TEXT, lit));
		String n = String.valueOf(TextureMashupClient.config().presets.size());
		text(n, px + SIDE_W - 9 - textRenderer.getWidth(n), y + 4, FAINT);
	}

	private void footer() {
		int y = py + ph - FOOT + 6;
		int x = px + pw - 8;
		x -= 52;
		button("button:done", Text.translatable("gui.done").getString(), x, y, 52, true, true, () -> finish(false));
		String export = Text.translatable("texture_mashup.save_pack").getString();
		int w = textRenderer.getWidth(export) + 16;
		x -= w + 5;
		button("button:export", export, x, y, w, false, true, () -> finish(true));
		String reset = Text.translatable("texture_mashup.reset").getString();
		w = textRenderer.getWidth(reset) + 16;
		x -= w + 5;
		button("button:reset", reset, x, y, w, false, !picks.isEmpty(), picks::clear);

		boolean dirty = !picks.equals(TextureMashupClient.config().picks);
		String status = Text.translatable(picks.isEmpty() ? "texture_mashup.status.none" : picks.size() == 1 ? "texture_mashup.status.one" : "texture_mashup.status.many", picks.size()).getString();
		if (dirty) status += Text.translatable("texture_mashup.status.dirty").getString();
		text(fit(status, x - px - 18), px + 10, y + 5, dirty ? TEXT : MUTED);
	}

	private boolean button(String key, String label, int x, int y, int w, boolean primary, boolean enabled, Runnable action) {
		boolean hover = enabled && zone(key, x, y, w, 16, action);
		float lit = glow(key, hover);
		if (primary) box(x, y, w, 16, mix(ACCENT, 0xFFFFE2A1, lit));
		else box(x, y, w, 16, mix(0x14FFFFFF, 0x30FFFFFF, lit));
		int color = primary ? ON_ACCENT : enabled ? mix(MUTED, TEXT, lit) : FAINT;
		text(label, x + (w - textRenderer.getWidth(label)) / 2, y + 4, color);
		return hover;
	}

	private void message(int cx, int cw, int top, int bottom, String line, String second) {
		int y = (top + bottom) / 2 - (second == null ? 4 : 10);
		text(line, cx + (cw - textRenderer.getWidth(line)) / 2, y, TEXT);
		if (second != null) text(second, cx + (cw - textRenderer.getWidth(second)) / 2, y + 12, MUTED);
	}

	private void noPacks(int cx, int cw, int top, int bottom) {
		message(cx, cw, top, bottom - 24, Text.translatable(failed ? "texture_mashup.failed.title" : "texture_mashup.empty").getString(),
				Text.translatable("texture_mashup.empty.hint").getString());
		String label = Text.translatable("texture_mashup.open_folder").getString();
		int w = textRenderer.getWidth(label) + 16;
		button("button:folder", label, cx + (cw - w) / 2, (top + bottom) / 2 + 6, w, false, true,
				() -> Util.getOperatingSystem().open(TextureMashupClient.packDir(client)));
	}

	private void cards(int cx, int cw, int top, int bottom) {
		Category category = Categories.byId(page);
		List<PackEntry> offers = offering(page);
		String chosen = picks.get(page);
		PackEntry from = pack(chosen);

		text(category.label(), cx + 10, top + 8, TEXT);
		String sub;
		int subColor = MUTED;
		if (chosen == null) {
			sub = Text.translatable(offers.isEmpty() ? "texture_mashup.style.nobody" : "texture_mashup.style.unchanged").getString();
		} else if (from == null) {
			sub = Text.translatable("texture_mashup.style.missing", chosen).getString();
			subColor = DANGER;
		} else {
			sub = Text.translatable("texture_mashup.style.from", from.title()).getString();
			subColor = ACCENT;
		}
		text(fit(sub, cw - 20), cx + 10, top + 20, subColor);

		int gridTop = top + 34;
		int pad = 10;
		int gap = 6;
		int columns = Math.max(2, (cw - pad * 2 + gap) / (104 + gap));
		int cardW = (cw - pad * 2 - gap * (columns - 1)) / columns;
		int cardH = 62;
		int count = offers.size() + 1;
		int rows = (count + columns - 1) / columns;
		mainScroll.update(dt, rows * (cardH + gap) + 4 - (bottom - gridTop));

		clipTop = gridTop;
		clipBottom = bottom;
		ctx.enableScissor(cx, gridTop, cx + cw, bottom);
		ctx.getMatrices().pushMatrix();
		float scroll = mainScroll.value;
		ctx.getMatrices().translate(0, -(scroll - Math.round(scroll)));
		for (int i = 0; i < count; i++) {
			int x = cx + pad + i % columns * (cardW + gap);
			int y = gridTop + 2 + i / columns * (cardH + gap) - Math.round(scroll);
			if (y + cardH < gridTop || y > bottom) continue;
			if (i == 0) {
				card("card:" + page + ":", x, y, cardW, cardH, Text.translatable("texture_mashup.card.none").getString(),
						Text.translatable("texture_mashup.card.none.sub").getString(), null, category.previews(), chosen == null, () -> pick(page, null));
			} else {
				PackEntry p = offers.get(i - 1);
				PackScan.Style style = p.scan().styles().get(page);
				String files = Text.translatable(style.files() == 1 ? "texture_mashup.card.file" : "texture_mashup.card.files", style.files()).getString();
				card("card:" + page + ":" + p.fileName(), x, y, cardW, cardH, p.title(), files, p, style.previews(), p.fileName().equals(chosen), () -> pick(page, p.fileName()));
			}
		}
		ctx.getMatrices().popMatrix();
		ctx.disableScissor();
		unclip();
		scrollbar(cx + cw - 4, gridTop, bottom, mainScroll);
	}

	private void card(String key, int x, int y, int w, int h, String name, String sub, PackEntry from, List<String> pictures, boolean selected, Runnable action) {
		boolean hover = zone(key, x, y, w, h, action);
		float lit = glow(key, hover);
		float on = glow(key + "#on", selected);
		ctx.getMatrices().pushMatrix();
		ctx.getMatrices().translate(0, -1.5f * lit);
		box(x, y, w, h, mix(mix(CARD, CARD_HOVER, lit), 0xFF2B2618, on * 0.9f));
		if (on > 0.01f) {
			outline(x, y, w, h, mix(0x00FFC857, ACCENT, on));
			box(x + w - 11, y + 5, 6, 6, mix(0x00FFC857, ACCENT, on));
		}

		int shown = Math.min(pictures.size(), Math.max(1, (w - 12) / (ICON + 4)));
		for (int i = 0; i < shown; i++) {
			int ix = x + 7 + i * (ICON + 4);
			int iy = y + 7;
			Previews.Tex tex = from == null ? previews.current(pictures.get(i)) : previews.pack(from.path(), pictures.get(i));
			float fade = tex == null ? 0 : clamp((Util.getMeasuringTimeMs() - tex.readyAt()) / 180f, 0, 1);
			if (fade < 1) box(ix, iy, ICON, ICON, mix(0x12FFFFFF, 0x00FFFFFF, fade));
			if (tex == null) continue;
			float scale = Math.min(ICON / (float) tex.width(), ICON / (float) tex.height());
			int dw = Math.max(1, Math.round(tex.width() * scale));
			int dh = Math.max(1, Math.round(tex.height() * scale));
			int tint = faded(0xFFFFFFFF, fade);
			if (tint >>> 24 > 3) {
				ctx.drawTexture(RenderPipelines.GUI_TEXTURED, tex.id(), ix + (ICON - dw) / 2, iy + (ICON - dh) / 2, 0f, 0f, dw, dh,
						tex.width(), tex.height(), tex.width(), tex.height(), tint);
			}
		}

		String shownName = fit(name, w - 14);
		text(shownName, x + 7, y + h - 24, mix(TEXT, 0xFFFFE9B8, on));
		text(fit(sub, w - 14), x + 7, y + h - 13, MUTED);
		ctx.getMatrices().popMatrix();
		if (hover && !shownName.equals(name)) tooltip = name;
	}

	private void scrollbar(int x, int top, int bottom, Scroll scroll) {
		if (scroll.max <= 0) return;
		int track = bottom - top - 4;
		int thumb = Math.max(12, Math.round(track * (track / (track + scroll.max))));
		int y = top + 2 + Math.round((track - thumb) * (scroll.value / scroll.max));
		fill(x, y, 2, thumb, 0x40FFFFFF);
	}

	private void presets(int cx, int cw, int top, int bottom) {
		Map<String, Map<String, String>> presets = TextureMashupClient.config().presets;
		text(Text.translatable("texture_mashup.presets").getString(), cx + 10, top + 8, TEXT);
		text(fit(Text.translatable("texture_mashup.presets.hint").getString(), cw - 20), cx + 10, top + 20, MUTED);

		int y = top + 38;
		nameField.setX(cx + 10);
		nameField.setY(y);
		String save = Text.translatable("texture_mashup.preset.save").getString();
		button("preset:save", save, cx + 146, y, textRenderer.getWidth(save) + 16, true, !picks.isEmpty(), this::savePreset);

		int listTop = y + 26;
		int rowH = 22;
		mainScroll.update(dt, presets.size() * rowH + 4 - (bottom - listTop));
		clipTop = listTop;
		clipBottom = bottom;
		ctx.enableScissor(cx, listTop, cx + cw, bottom);
		if (presets.isEmpty()) text(Text.translatable("texture_mashup.presets.none").getString(), cx + 10, listTop + 6, FAINT);
		int i = 0;
		for (Map.Entry<String, Map<String, String>> e : presets.entrySet()) {
			int ry = listTop + 2 + i++ * rowH - Math.round(mainScroll.value);
			if (ry + rowH < listTop || ry > bottom) continue;
			String name = e.getKey();
			boolean current = e.getValue().equals(picks);
			box(cx + 10, ry, cw - 20, rowH - 3, current ? 0xFF2B2618 : CARD);
			if (current) outline(cx + 10, ry, cw - 20, rowH - 3, ACCENT);
			String size = Text.translatable(e.getValue().size() == 1 ? "texture_mashup.status.one" : "texture_mashup.status.many", e.getValue().size()).getString();
			String delete = Text.translatable("texture_mashup.preset.delete").getString();
			String use = Text.translatable("texture_mashup.preset.use").getString();
			int dw = textRenderer.getWidth(delete) + 12;
			int uw = textRenderer.getWidth(use) + 12;
			int bx = cx + cw - 14 - dw;
			button("preset:delete:" + name, delete, bx, ry + 1, dw, false, true, () -> {
				presets.remove(name);
				TextureMashupClient.saveConfig();
			});
			bx -= uw + 4;
			button("preset:use:" + name, use, bx, ry + 1, uw, false, !current, () -> {
				picks.clear();
				picks.putAll(e.getValue());
			});
			text(fit(name, bx - cx - 24 - textRenderer.getWidth(size) - 8), cx + 17, ry + 5, current ? ACCENT : TEXT);
			text(size, bx - 8 - textRenderer.getWidth(size), ry + 5, MUTED);
		}
		ctx.disableScissor();
		unclip();
		scrollbar(cx + cw - 4, listTop, bottom, mainScroll);
	}
}
