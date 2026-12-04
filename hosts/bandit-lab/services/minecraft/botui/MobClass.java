package botui;

import java.util.Set;

/** Danger class of an entity type for the hub's danger map. Pure (no Bukkit); {@code type} is the lower-case entity key. */
final class MobClass {
    private static final Set<String> NEUTRAL = Set.of("enderman", "spider", "cave_spider", "piglin", "zombified_piglin", "wolf", "bee",
        "iron_golem", "llama", "trader_llama", "polar_bear", "panda", "dolphin", "goat");
    private static final Set<String> DANGER = Set.of("enderman", "spider", "cave_spider");

    private MobClass() {}

    /** "hostile", "neutral" or "passive"; null = not sampled. The neutral list wins over {@code enemy} (Bukkit marks enderman and spider as Enemy). */
    static String of(String type, boolean enemy) {
        if (type.equals("player") || type.equals("armor_stand")) return null;
        if (NEUTRAL.contains(type)) return "neutral";
        return enemy ? "hostile" : "passive";
    }

    static boolean danger(String type) {
        return DANGER.contains(type);
    }
}
