package texturemashup.core;

import java.util.List;
import java.util.regex.Pattern;

/**
 * The styles a player can pick: every file of a resource pack that changes how
 * something looks belongs to exactly one of them.
 *
 * <p>A file is described by a short key such as {@code item/diamond_sword}:
 * the texture, its model and its item definition all share that key, so they
 * always travel together.
 */
public final class Categories {
	/** One style. {@code previews} are the textures a card tries to show first. */
	public record Category(String id, String label, Pattern pattern, List<String> previews) {
		boolean matches(String key) {
			return pattern.matcher(key).matches();
		}
	}

	private static final String FOOD = "apple|golden_apple|enchanted_golden_apple|golden_carrot|bread|cookie|cake|pumpkin_pie|melon_slice|glistering_melon_slice"
			+ "|beef|porkchop|chicken|mutton|rabbit|cod|salmon|tropical_fish|pufferfish|cooked_[a-z]+|baked_potato|potato|poisonous_potato|carrot"
			+ "|beetroot|beetroot_soup|mushroom_stew|rabbit_stew|suspicious_stew|sweet_berries|glow_berries|dried_kelp|chorus_fruit|rotten_flesh|spider_eye";
	private static final String MINERALS = "diamond|emerald|gold_ingot|iron_ingot|copper_ingot|netherite_ingot|netherite_scrap|raw_[a-z]+|coal|charcoal"
			+ "|lapis_lazuli|redstone|quartz|amethyst_shard|gold_nugget|iron_nugget|copper_nugget";

	/** In order: the first style whose pattern fits a file gets it. */
	public static final List<Category> ALL = List.of(
			cat("swords", "Swords", "item/[a-z_]*sword", "item/diamond_sword", "item/netherite_sword", "item/iron_sword"),
			cat("axes", "Axes", "item/[a-z]+_axe", "item/diamond_axe", "item/netherite_axe", "item/iron_axe"),
			cat("tools", "Tools", "item/([a-z]+_(pickaxe|shovel|hoe)|shears|flint_and_steel|fishing_rod.*|brush)",
					"item/diamond_pickaxe", "item/diamond_shovel", "item/shears"),
			cat("mace", "Mace & spears", "item/(mace|[a-z]+_spear(_in_hand)?|trident.*|wind_charge)|entity/(trident.*|projectiles/wind_charge)",
					"item/mace", "item/diamond_spear", "item/trident"),
			cat("bows", "Bows & arrows", "item/(bow|crossbow|arrow|spectral_arrow|tipped_arrow)(_.*)?|entity/projectiles/(arrow|spectral_arrow|tipped_arrow).*",
					"item/bow", "item/crossbow_standby", "item/arrow"),
			cat("armor", "Armor", "item/([a-z]+_(helmet|chestplate|leggings|boots)(_.*)?|elytra.*)|entity/(equipment/.*|elytra.*)|trims/.*|models/armor/.*",
					"item/diamond_chestplate", "item/diamond_helmet", "item/netherite_chestplate"),
			cat("totem", "Totem & shield", "item/(totem_of_undying|shield.*)|entity/shield.*",
					"item/totem_of_undying", "entity/shield_base_nopattern", "entity/shield_base"),
			cat("crystal", "Crystal & anchor", "entity/end_crystal/.*|item/(end_crystal|glowstone_dust)|block/(respawn_anchor.*|obsidian|crying_obsidian|glowstone|tnt_.*)",
					"item/end_crystal", "block/respawn_anchor_side4", "block/obsidian"),
			cat("pearls", "Pearls & potions", "item/(ender_pearl|ender_eye|(splash_|lingering_)?potion.*|experience_bottle|glass_bottle|honey_bottle|ominous_bottle|dragon_breath)",
					"item/ender_pearl", "item/splash_potion", "item/experience_bottle"),
			cat("food", "Food", "item/(" + FOOD + ")", "item/golden_apple", "item/cooked_beef", "item/golden_carrot"),
			cat("ores", "Ores & gems", "block/([a-z_]*_ore|raw_[a-z]+_block|ancient_debris.*|(diamond|emerald|gold|iron|copper|netherite|lapis|redstone|coal|quartz|amethyst)_block)|item/(" + MINERALS + ")",
					"block/diamond_ore", "item/diamond", "block/emerald_ore"),
			cat("items", "Other items", "item/.*", "item/book", "item/bone", "item/stick"),
			cat("fire", "Fire", "block/(soul_)?fire_\\d+", "block/fire_0", "block/soul_fire_0"),
			cat("blocks", "Blocks", "block/.*", "block/grass_block_side", "block/stone", "block/oak_planks"),
			cat("hud", "Hotbar & hearts", "gui/(sprites/hud/.*|icons|widgets)", "gui/sprites/hud/heart/full", "gui/sprites/hud/crosshair", "gui/sprites/hud/food_full"),
			cat("inventory", "Inventory", "gui/(container/.*|sprites/container/.*|sprites/recipe_book/.*|recipe_book)", "gui/container/inventory"),
			cat("menus", "Menus & buttons", "gui/.*", "gui/sprites/widget/button", "gui/title/minecraft"),
			cat("particles", "Particles", "particle/.*", "particle/critical_hit", "particle/damage", "particle/heart"),
			cat("sky", "Sky & weather", "environment/.*", "environment/celestial/sun", "environment/celestial/moon/full_moon", "environment/clouds"),
			cat("mobs", "Mobs & players", "entity/.*", "entity/creeper/creeper", "entity/zombie/zombie"),
			cat("sounds", "Sounds", "sounds/.*"),
			cat("font", "Font", "font/.*", "font/ascii"),
			cat("other", "Everything else", ".*", "mob_effect/strength", "painting/kebab"));

	private Categories() {
	}

	private static Category cat(String id, String label, String regex, String... previews) {
		return new Category(id, label, Pattern.compile(regex), List.of(previews));
	}

	public static Category byId(String id) {
		for (Category c : ALL) {
			if (c.id().equals(id)) return c;
		}
		return null;
	}

	/**
	 * The key of a pack file, or null when the file is not part of any style
	 * (language files, shaders, the pack's own icon and so on).
	 *
	 * @param path a path inside the pack that starts with {@code assets/}
	 */
	public static String key(String path) {
		String[] parts = path.split("/", 4);
		if (parts.length < 3 || !parts[0].equals("assets")) return null;
		if (parts.length == 3) return parts[2].equals("sounds.json") ? "sounds/sounds.json" : null;
		String kind = parts[2];
		String rest = parts[3];
		switch (kind) {
			case "textures":
				if (rest.endsWith(".png")) return rest.substring(0, rest.length() - 4);
				if (rest.endsWith(".png.mcmeta")) return rest.substring(0, rest.length() - 11);
				return null;
			case "models":
				return rest.endsWith(".json") ? rest.substring(0, rest.length() - 5) : null;
			case "items":
				return rest.endsWith(".json") ? "item/" + rest.substring(0, rest.length() - 5) : null;
			case "blockstates":
				return rest.endsWith(".json") ? "block/" + rest.substring(0, rest.length() - 5) : null;
			case "equipment":
				return rest.endsWith(".json") ? "entity/equipment/" + rest.substring(0, rest.length() - 5) : null;
			case "particles":
				return rest.endsWith(".json") ? "particle/" + rest.substring(0, rest.length() - 5) : null;
			case "sounds":
				return "sounds/" + rest;
			case "font":
				return "font/" + rest;
			default:
				return null;
		}
	}

	/** The style a pack file belongs to, or null when it belongs to none. */
	public static Category of(String path) {
		String key = key(path);
		if (key == null) return null;
		for (Category c : ALL) {
			if (c.matches(key)) return c;
		}
		return null;
	}
}
