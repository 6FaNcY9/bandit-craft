package botui;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** One sample of mobs (built over several slices) plus the chunks it covered. Pure (no Bukkit), single-threaded. */
final class MobSample {
    record Mob(int id, String type, String cls, boolean danger, double x, double y, double z) {}

    private final Map<Integer, Mob> mobs = new LinkedHashMap<>();
    private final List<Integer> chunks = new ArrayList<>();

    /** Coordinates are rounded to 0.1; the same id again replaces the earlier entry; a type without a class is ignored. */
    void add(int id, String type, boolean enemy, double x, double y, double z) {
        String cls = MobClass.of(type, enemy);
        if (cls == null) return;
        mobs.put(id, new Mob(id, type, cls, MobClass.danger(type), round(x), round(y), round(z)));
    }

    void chunk(int cx, int cz) {
        chunks.add(cx);
        chunks.add(cz);
    }

    int size() {
        return mobs.size();
    }

    /** Flat cx, cz, cx, cz... */
    int[] chunks() {
        return chunks.stream().mapToInt(Integer::intValue).toArray();
    }

    /** At most {@code max} mobs: hostile, then dangerous neutral, neutral, passive; inside a rank nearest to a player (flat x, z...) first. */
    List<Mob> capped(double[] playersXZ, int max) {
        return mobs.values().stream()
            .sorted(Comparator.comparingInt(MobSample::rank).thenComparingDouble(m -> dist2(m, playersXZ)))
            .limit(Math.max(0, max)).toList();
    }

    private static int rank(Mob m) {
        return switch (m.cls()) {
            case "hostile" -> 0;
            case "neutral" -> m.danger() ? 1 : 2;
            default -> 3;
        };
    }

    private static double dist2(Mob m, double[] p) {
        double best = 0;
        for (int i = 0; i + 1 < p.length; i += 2) {
            double dx = m.x() - p[i], dz = m.z() - p[i + 1], d = dx * dx + dz * dz;
            if (i == 0 || d < best) best = d;
        }
        return best;
    }

    private static double round(double v) {
        return Math.round(v * 10) / 10.0;
    }
}
